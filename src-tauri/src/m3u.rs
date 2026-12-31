//! M3U playlist files: the format nearly every music player can read.

use std::fs;
use std::path::{Component, Path, PathBuf};

use crate::error::AppError;
use crate::metadata::Track;
use crate::textfile;

const MAX_BYTES: u64 = 10 * 1024 * 1024;

fn is_playlist_path(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("m3u") || e.eq_ignore_ascii_case("m3u8"))
}

fn require_absolute(raw: &str) -> Result<PathBuf, AppError> {
    let path = PathBuf::from(raw);
    if !path.is_absolute() {
        return Err(AppError::invalid(format!("path must be absolute: {raw}")));
    }
    Ok(path)
}

/// Both the path and what it points to must be a playlist, so that a link named
/// `x.m3u` cannot be used to read or replace another file.
fn check_target(path: &Path) -> Result<(), AppError> {
    let real =
        fs::canonicalize(path).map_err(|e| AppError::from_io(&e, &path.to_string_lossy()))?;
    if !is_playlist_path(path) || !is_playlist_path(&real) || !real.is_file() {
        return Err(AppError::invalid("not an M3U playlist file"));
    }
    Ok(())
}

/// Resolves `.` and `..` without looking at the disk, so that entries compare
/// equal to the paths a library scan finds.
fn normalize(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for part in path.components() {
        match part {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other),
        }
    }
    out
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let code = (bytes[i] == b'%')
            .then(|| s.get(i + 1..i + 3))
            .flatten()
            .filter(|h| h.bytes().all(|b| b.is_ascii_hexdigit()))
            .and_then(|h| u8::from_str_radix(h, 16).ok());
        match code {
            Some(b) => {
                out.push(b);
                i += 3;
            }
            None => {
                out.push(bytes[i]);
                i += 1;
            }
        }
    }
    textfile::decode(&out)
}

fn percent_encode(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'/' | b'-' | b'_' | b'.' | b'~' | b':' => {
                (b as char).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}

/// The path a line stands for. `None` for web addresses.
fn entry_path(line: &str, base: &Path) -> Option<PathBuf> {
    let scheme = line.split_once("://").map(|(s, _)| s.to_ascii_lowercase());
    let raw = match scheme.as_deref() {
        Some("file") => {
            let rest = &line["file://".len()..];
            // After the host, which is empty or this computer.
            let path = percent_decode(&rest[rest.find('/')?..]);
            // file:///C:/Music
            if cfg!(windows) {
                path.trim_start_matches('/').to_string()
            } else {
                path
            }
        }
        Some(s) if !s.is_empty() && s.bytes().all(|b| b.is_ascii_alphanumeric()) => return None,
        _ => line.to_string(),
    };
    let path = normalize(&base.join(&raw));
    // Written on Windows, read elsewhere.
    if !cfg!(windows) && raw.contains('\\') && !path.exists() {
        return Some(normalize(&base.join(raw.replace('\\', "/"))));
    }
    Some(path)
}

/// Reads a playlist file. Entries are not checked; `None` is one that is not a
/// file at all.
pub fn read(raw: &str) -> Result<(String, Vec<Option<PathBuf>>), AppError> {
    let path = require_absolute(raw)?;
    check_target(&path)?;
    let text = textfile::read(&path, MAX_BYTES)?;
    let base = path.parent().unwrap_or(Path::new("/"));
    let entries = text
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with('#'))
        .map(|l| entry_path(l, base))
        .collect();
    let name = path
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    Ok((name, entries))
}

/// How `path` is written in a playlist kept in `base`: relative if it is below
/// that folder, so that both can be moved together.
fn entry_line(path: &str, base: &Path) -> String {
    if path.contains(['\n', '\r']) {
        let slash = if path.starts_with('/') { "" } else { "/" };
        return format!("file://{slash}{}", percent_encode(&path.replace('\\', "/")));
    }
    match Path::new(path).strip_prefix(base) {
        Ok(rel) => {
            let rel = rel.to_string_lossy();
            // Not to be taken for a comment.
            if rel.starts_with('#') {
                format!("./{rel}")
            } else {
                rel.into_owned()
            }
        }
        Err(_) => path.to_string(),
    }
}

/// Writes a playlist file. `tracks` has the details of the entries that are
/// available. Returns the path written.
pub fn write(raw: &str, entries: &[(String, Option<Track>)]) -> Result<PathBuf, AppError> {
    let mut path = require_absolute(raw)?;
    if !is_playlist_path(&path) {
        // The save dialog has not asked about replacing this name.
        let mut name = path.into_os_string();
        name.push(".m3u8");
        path = PathBuf::from(name);
        if path.exists() {
            return Err(AppError::invalid(format!(
                "{} already exists",
                path.to_string_lossy()
            )));
        }
    }
    if fs::symlink_metadata(&path).is_ok() {
        check_target(&path)?;
    }
    let base = path.parent().unwrap_or(Path::new("/"));
    let one_line = |s: &str| s.replace(['\n', '\r'], " ");

    let mut out = String::from("#EXTM3U\n");
    for (entry, track) in entries {
        if let Some(t) = track {
            let artist = t.artist.as_deref().map(|a| format!("{a} - "));
            out.push_str(&format!(
                "#EXTINF:{},{}{}\n",
                t.duration_secs.round() as i64,
                one_line(&artist.unwrap_or_default()),
                one_line(&t.title)
            ));
        }
        out.push_str(&entry_line(entry, base));
        out.push('\n');
    }
    fs::write(&path, out).map_err(|e| AppError::from_io(&e, &path.to_string_lossy()))?;
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::paths::test_util::TempDir;

    fn text(p: &Path) -> &str {
        p.to_str().unwrap()
    }

    #[cfg(unix)]
    #[test]
    fn reads_the_ways_players_write_entries() {
        let t = TempDir::new("m3u-read");
        let f = t.path().join("Mix.M3U");
        fs::write(
            &f,
            "\u{feff}#EXTM3U\r\n#EXTINF:1,x\r\na.mp3\r\n./sub/b.mp3\n../c.mp3\n\n/abs/d.mp3\n\
             file:///abs/e%20%C3%A9.mp3\nfile://localhost/abs/f.mp3\nhttp://radio/x.mp3\n\
             sub\\g.mp3\n100%.mp3\n",
        )
        .unwrap();
        let (name, entries) = read(text(&f)).unwrap();
        assert_eq!(name, "Mix");
        let dir = t.path();
        let want: Vec<Option<PathBuf>> = vec![
            Some(dir.join("a.mp3")),
            Some(dir.join("sub/b.mp3")),
            Some(dir.parent().unwrap().join("c.mp3")),
            Some("/abs/d.mp3".into()),
            Some("/abs/e é.mp3".into()),
            Some("/abs/f.mp3".into()),
            None,
            Some(dir.join("sub/g.mp3")),
            Some(dir.join("100%.mp3")),
        ];
        assert_eq!(entries, want);
    }

    #[test]
    fn what_is_written_reads_back_the_same() {
        let t = TempDir::new("m3u-write");
        let dir = t.path().join("lists");
        fs::create_dir_all(&dir).unwrap();
        let mut paths = vec![
            dir.join("in here.mp3"),
            dir.join("#1.mp3"),
            t.path().join("elsewhere.mp3"),
        ];
        if cfg!(unix) {
            paths.push(dir.join("two\nlines %20.mp3"));
        }
        let entries: Vec<_> = paths.iter().map(|p| (text(p).to_string(), None)).collect();
        let written = write(text(&dir.join("My list")), &entries).unwrap();
        assert_eq!(written, dir.join("My list.m3u8"));
        assert!(fs::read_to_string(&written)
            .unwrap()
            .starts_with("#EXTM3U\nin here.mp3\n./#1.mp3\n"));
        let (_, back) = read(text(&written)).unwrap();
        assert_eq!(back.into_iter().flatten().collect::<Vec<_>>(), paths);
    }

    #[test]
    fn does_not_touch_other_files() {
        let t = TempDir::new("m3u-safe");
        let other = t.path().join("notes.txt");
        fs::write(&other, "keep").unwrap();
        assert!(read(text(&other)).is_err());
        assert!(read("relative.m3u").is_err());

        // An extension was added, so the dialog did not ask about this file.
        let list = t.path().join("a.m3u8");
        fs::write(&list, "old").unwrap();
        assert!(write(text(&t.path().join("a")), &[]).is_err());
        assert_eq!(fs::read_to_string(&list).unwrap(), "old");
        // Chosen by its full name, it is replaced.
        write(text(&list), &[]).unwrap();
        assert_eq!(fs::read_to_string(&list).unwrap(), "#EXTM3U\n");

        #[cfg(unix)]
        {
            let link = t.path().join("link.m3u");
            std::os::unix::fs::symlink(&other, &link).unwrap();
            assert!(read(text(&link)).is_err());
            assert!(write(text(&link), &[]).is_err());
            assert_eq!(fs::read_to_string(&other).unwrap(), "keep");
        }
    }
}
