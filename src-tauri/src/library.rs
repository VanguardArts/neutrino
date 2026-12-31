//! The library index: tags and cover thumbnails of scanned files, in SQLite.
//!
//! It is only a cache. A file is read again when its size or modification time
//! changes, and an index that is damaged or from another version is started
//! over. If it cannot be used at all, files are simply read each time.
//!
//! It has a file of its own, so that it can never put playlists and settings
//! at risk.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

use base64::engine::general_purpose::STANDARD;
use base64::Engine as _;
use rusqlite::{params, Connection, OptionalExtension};

use crate::metadata::{collect_audio_files, read_artwork_bytes, read_track, Track};

const FILE_NAME: &str = "library.sqlite3";
/// Raise this whenever `Track` or the tables change.
const VERSION: i64 = 1;
/// Longest side of a thumbnail, in pixels.
const COVER_SIZE: u32 = 320;
/// Largest embedded picture to decode, in pixels per side.
const MAX_PICTURE: u32 = 12_000;

/// What tells one version of a file from another.
#[derive(Clone, Copy, PartialEq, Eq)]
struct Stamp {
    mtime: i64,
    size: i64,
}

impl Stamp {
    fn of(path: &Path) -> Option<Self> {
        let meta = fs::metadata(path).ok()?;
        let mtime = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_nanos() as i64)
            .unwrap_or(0);
        Some(Self {
            mtime,
            size: meta.len() as i64,
        })
    }
}

pub struct LibraryIndex {
    inner: Mutex<Option<Connection>>,
    dir: PathBuf,
}

/// `dir` with a trailing separator, so that `/music` does not match `/music-old`.
fn prefix(dir: &Path) -> String {
    let mut s = dir.to_string_lossy().into_owned();
    if !s.ends_with(std::path::MAIN_SEPARATOR) {
        s.push(std::path::MAIN_SEPARATOR);
    }
    s
}

fn text(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

/// Runs `f` on every item, on as many threads as the machine has (up to 8), and
/// returns the results in order.
fn parallel<T: Sync, R: Send>(items: &[T], f: impl Fn(&T) -> R + Sync) -> Vec<R> {
    let threads = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(1)
        .min(8)
        .min(items.len().max(1));
    let next = AtomicUsize::new(0);
    let mut results: Vec<(usize, R)> = std::thread::scope(|s| {
        let workers: Vec<_> = (0..threads)
            .map(|_| {
                s.spawn(|| {
                    let mut out = Vec::new();
                    loop {
                        let i = next.fetch_add(1, Ordering::Relaxed);
                        let Some(item) = items.get(i) else {
                            return out;
                        };
                        out.push((i, f(item)));
                    }
                })
            })
            .collect();
        workers
            .into_iter()
            .flat_map(|w| match w.join() {
                Ok(out) => out,
                Err(panic) => std::panic::resume_unwind(panic),
            })
            .collect()
    });
    results.sort_by_key(|(i, _)| *i);
    results.into_iter().map(|(_, r)| r).collect()
}

impl LibraryIndex {
    pub fn new(dir: PathBuf) -> Self {
        Self {
            inner: Mutex::new(None),
            dir,
        }
    }

    fn open(path: &Path) -> rusqlite::Result<Connection> {
        let conn = Connection::open(path)?;
        conn.busy_timeout(std::time::Duration::from_secs(5))?;
        // Losing the last writes in a crash only means reading files again.
        conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;")?;
        let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        if version != VERSION {
            conn.execute_batch(&format!(
                "BEGIN;
                 DROP TABLE IF EXISTS tracks;
                 DROP TABLE IF EXISTS covers;
                 CREATE TABLE tracks (
                    path  TEXT PRIMARY KEY,
                    mtime INTEGER NOT NULL,
                    size  INTEGER NOT NULL,
                    data  TEXT NOT NULL
                 ) WITHOUT ROWID;
                 CREATE TABLE covers (
                    path  TEXT PRIMARY KEY,
                    mtime INTEGER NOT NULL,
                    size  INTEGER NOT NULL,
                    jpeg  BLOB
                 );
                 PRAGMA user_version = {VERSION};
                 COMMIT;"
            ))?;
        }
        Ok(conn)
    }

    /// Opens the index, replacing a damaged one with a new one.
    fn open_or_reset(&self) -> Result<Connection, String> {
        fs::create_dir_all(&self.dir).map_err(|e| format!("create data dir: {e}"))?;
        let path = self.dir.join(FILE_NAME);
        Self::open(&path).or_else(|first| {
            for suffix in ["", "-wal", "-shm"] {
                let _ = fs::remove_file(self.dir.join(format!("{FILE_NAME}{suffix}")));
            }
            Self::open(&path).map_err(|e| format!("open library index: {first}; then: {e}"))
        })
    }

    /// Runs `f` on the index. `None`, after logging, when it cannot be used.
    fn with<T>(&self, f: impl FnOnce(&mut Connection) -> rusqlite::Result<T>) -> Option<T> {
        // A panic elsewhere cannot leave the connection half-changed: SQLite
        // rolls back a transaction that is dropped.
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if guard.is_none() {
            match self.open_or_reset() {
                Ok(conn) => *guard = Some(conn),
                Err(e) => {
                    eprintln!("[neutrino] {e}");
                    return None;
                }
            }
        }
        let result = f(guard.as_mut()?);
        if let Err(e) = &result {
            eprintln!("[neutrino] library index: {e}");
            // Damage found while reading: check, and maybe start over, next time.
            *guard = None;
        }
        result.ok()
    }

    /// Indexed tracks under `dir`, by path.
    fn rows_under(&self, dir: &Path) -> HashMap<String, (Stamp, Track)> {
        let prefix = prefix(dir);
        self.with(|conn| {
            let mut stmt = conn.prepare(
                "SELECT path, mtime, size, data FROM tracks WHERE substr(path, 1, ?2) = ?1",
            )?;
            let rows = stmt.query_map(params![prefix, prefix.chars().count() as i64], |r| {
                let stamp = Stamp {
                    mtime: r.get(1)?,
                    size: r.get(2)?,
                };
                Ok((r.get::<_, String>(0)?, stamp, r.get::<_, String>(3)?))
            })?;
            let mut out = HashMap::new();
            for row in rows {
                let (path, stamp, data) = row?;
                if let Ok(track) = serde_json::from_str(&data) {
                    out.insert(path, (stamp, track));
                }
            }
            Ok(out)
        })
        .unwrap_or_default()
    }

    /// What the last scan of these folders found, without looking at the disk.
    pub fn cached(&self, dirs: &[PathBuf]) -> Vec<Track> {
        let mut seen = HashSet::new();
        dirs.iter()
            .flat_map(|dir| self.rows_under(dir))
            .filter(|(path, _)| seen.insert(path.clone()))
            .map(|(_, (_, track))| track)
            .collect()
    }

    /// Finds all tracks under `root`, reading only new and changed files.
    pub fn scan(&self, root: &Path) -> Result<Vec<Track>, String> {
        let mut files = Vec::new();
        collect_audio_files(root, &mut files)?;
        files.sort();

        let mut known = self.rows_under(root);
        let stamps = parallel(&files, |p| Stamp::of(p));
        let mut tracks: Vec<Option<Track>> = Vec::with_capacity(files.len());
        let mut stale = Vec::new();
        for (i, file) in files.iter().enumerate() {
            let row = known.remove(&text(file));
            tracks.push(match row {
                Some((stamp, track)) if stamps[i] == Some(stamp) => Some(track),
                _ => {
                    stale.push(i);
                    None
                }
            });
        }
        let read = parallel(&stale, |&i| read_track(&files[i]));

        // Whatever is left in `known` is gone from the folder.
        if !read.is_empty() || !known.is_empty() {
            self.with(|conn| {
                let tx = conn.transaction()?;
                {
                    let mut insert = tx.prepare(
                        "INSERT OR REPLACE INTO tracks (path, mtime, size, data)
                         VALUES (?1, ?2, ?3, ?4)",
                    )?;
                    for (&i, track) in stale.iter().zip(&read) {
                        let (Some(stamp), Ok(data)) = (stamps[i], serde_json::to_string(track))
                        else {
                            continue;
                        };
                        insert.execute(params![track.path, stamp.mtime, stamp.size, data])?;
                    }
                    let mut delete = tx.prepare("DELETE FROM tracks WHERE path = ?1")?;
                    for path in known.keys() {
                        delete.execute([path])?;
                    }
                    tx.execute(
                        "DELETE FROM covers WHERE path NOT IN (SELECT path FROM tracks)",
                        [],
                    )?;
                }
                tx.commit()
            });
        }

        for (i, track) in stale.into_iter().zip(read) {
            tracks[i] = Some(track);
        }
        Ok(tracks.into_iter().flatten().collect())
    }

    /// Reads several files, in order, using the index where it is up to date.
    /// Files that do not exist are left out.
    pub fn read(&self, paths: &[PathBuf]) -> Vec<Track> {
        let known: Vec<Option<(Stamp, String)>> = self
            .with(|conn| {
                let mut stmt =
                    conn.prepare("SELECT mtime, size, data FROM tracks WHERE path = ?1")?;
                paths
                    .iter()
                    .map(|p| {
                        stmt.query_row([text(p)], |r| {
                            let stamp = Stamp {
                                mtime: r.get(0)?,
                                size: r.get(1)?,
                            };
                            Ok((stamp, r.get(2)?))
                        })
                        .optional()
                    })
                    .collect()
            })
            .unwrap_or_else(|| vec![None; paths.len()]);
        let items: Vec<_> = paths.iter().zip(known).collect();
        parallel(&items, |(path, known)| {
            let stamp = Stamp::of(path)?;
            known
                .as_ref()
                .filter(|(s, _)| *s == stamp)
                .and_then(|(_, data)| serde_json::from_str(data).ok())
                .or_else(|| Some(read_track(path)))
        })
        .into_iter()
        .flatten()
        .collect()
    }

    /// A small version of a track's embedded cover, as a `data:` URL.
    pub fn cover(&self, path: &Path) -> Option<String> {
        let stamp = Stamp::of(path)?;
        let key = text(path);
        let known: Option<Option<Vec<u8>>> = self
            .with(|conn| {
                conn.query_row(
                    "SELECT jpeg FROM covers WHERE path = ?1 AND mtime = ?2 AND size = ?3",
                    params![key, stamp.mtime, stamp.size],
                    |r| r.get(0),
                )
                .optional()
            })
            .flatten();
        let jpeg = known.unwrap_or_else(|| {
            let jpeg = read_artwork_bytes(&key)
                .ok()
                .flatten()
                .and_then(|(data, _)| thumbnail(&data));
            // Also remembered when there is none.
            self.with(|conn| {
                conn.execute(
                    "INSERT OR REPLACE INTO covers (path, mtime, size, jpeg)
                     VALUES (?1, ?2, ?3, ?4)",
                    params![key, stamp.mtime, stamp.size, jpeg],
                )
            });
            jpeg
        });
        jpeg.map(|j| format!("data:image/jpeg;base64,{}", STANDARD.encode(j)))
    }
}

/// Shrinks a picture to a JPEG thumbnail. `None` if it cannot be decoded.
fn thumbnail(data: &[u8]) -> Option<Vec<u8>> {
    let mut reader = image::ImageReader::new(Cursor::new(data))
        .with_guessed_format()
        .ok()?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(MAX_PICTURE);
    limits.max_image_height = Some(MAX_PICTURE);
    reader.limits(limits);
    let picture = reader.decode().ok()?;
    let small = if picture.width().max(picture.height()) > COVER_SIZE {
        picture.thumbnail(COVER_SIZE, COVER_SIZE)
    } else {
        picture
    };
    let mut out = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 82)
        .encode_image(&small.to_rgb8())
        .ok()?;
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::paths::test_util::TempDir;

    fn index(t: &TempDir) -> LibraryIndex {
        LibraryIndex::new(t.path().join("data"))
    }

    fn touch(t: &TempDir, name: &str, contents: &str) -> PathBuf {
        let p = t.path().join("music").join(name);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(&p, contents).unwrap();
        p
    }

    fn titles(tracks: &[Track]) -> Vec<&str> {
        tracks.iter().map(|t| t.title.as_str()).collect()
    }

    /// Changes an indexed title, to tell cached tracks from ones just read.
    fn mark(ix: &LibraryIndex) {
        ix.with(|c| {
            c.execute(
                "UPDATE tracks SET data = json_set(data, '$.title', 'cached')",
                [],
            )
        })
        .unwrap();
    }

    #[test]
    fn scan_reads_only_what_changed() {
        let t = TempDir::new("ix-scan");
        let ix = index(&t);
        let root = t.path().join("music");
        touch(&t, "a.mp3", "a");
        let b = touch(&t, "b.mp3", "b");
        let c = touch(&t, "c.mp3", "c");
        assert_eq!(titles(&ix.scan(&root).unwrap()), ["a", "b", "c"]);

        mark(&ix);
        fs::write(&b, "longer").unwrap();
        fs::remove_file(&c).unwrap();
        touch(&t, "sub/d.mp3", "d");
        assert_eq!(titles(&ix.scan(&root).unwrap()), ["cached", "b", "d"]);
        // The deleted file has left the index.
        assert_eq!(ix.cached(&[root]).len(), 3);
    }

    #[test]
    fn cached_works_without_the_files_and_only_within_the_folders() {
        let t = TempDir::new("ix-cached");
        touch(&t, "one/a.mp3", "a");
        touch(&t, "one-more/b.mp3", "b");
        let music = t.path().join("music");
        index(&t).scan(&music).unwrap();
        fs::remove_dir_all(&music).unwrap();

        let ix = index(&t);
        let one = music.join("one");
        assert_eq!(titles(&ix.cached(std::slice::from_ref(&one))), ["a"]);
        // Overlapping folders do not repeat tracks.
        assert_eq!(ix.cached(&[music, one]).len(), 2);
    }

    #[test]
    fn read_uses_the_index_keeps_order_and_skips_missing_files() {
        let t = TempDir::new("ix-read");
        let ix = index(&t);
        let a = touch(&t, "a.mp3", "a");
        ix.scan(&t.path().join("music")).unwrap();
        mark(&ix);
        let b = touch(&t, "b.mp3", "b");
        let gone = t.path().join("gone.mp3");
        assert_eq!(titles(&ix.read(&[b, gone, a])), ["b", "cached"]);
    }

    #[test]
    fn a_damaged_or_old_index_is_started_over() {
        let t = TempDir::new("ix-bad");
        touch(&t, "a.mp3", "a");
        let root = t.path().join("music");
        let file = t.path().join("data").join(FILE_NAME);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(
            &file,
            "this is not a database, but it is long enough ".repeat(40),
        )
        .unwrap();
        assert_eq!(index(&t).scan(&root).unwrap().len(), 1);
        assert_eq!(index(&t).cached(std::slice::from_ref(&root)).len(), 1);

        let conn = Connection::open(&file).unwrap();
        conn.execute_batch("PRAGMA user_version = 999").unwrap();
        drop(conn);
        assert!(index(&t).cached(&[root]).is_empty());
    }

    #[test]
    fn thumbnails_are_small_and_bad_pictures_are_ignored() {
        let big = image::RgbaImage::from_pixel(1000, 500, image::Rgba([200, 30, 30, 128]));
        let mut png = Cursor::new(Vec::new());
        big.write_to(&mut png, image::ImageFormat::Png).unwrap();
        let small = image::load_from_memory(&thumbnail(png.get_ref()).unwrap()).unwrap();
        assert_eq!((small.width(), small.height()), (320, 160));
        assert!(thumbnail(b"not a picture").is_none());
    }

    #[test]
    fn parallel_keeps_order() {
        let items: Vec<usize> = (0..500).collect();
        assert_eq!(parallel(&items, |i| i * 2)[499], 998);
        assert!(parallel(&[] as &[usize], |i| *i).is_empty());
    }
}
