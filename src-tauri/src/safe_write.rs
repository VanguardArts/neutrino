//! Crash-safe file edits: change a temporary copy, then swap it in.
//!
//! The original is either untouched or fully replaced, never half-written, so
//! a crash, a full disk, or a failed edit cannot damage a music file.
//!
//! It is also safe for a file that is being played. The decoder keeps reading
//! the file it opened, which stays intact until it is closed: on Unix a rename
//! leaves the old file data alive, and on Windows Rust opens files with
//! delete sharing, which lets NTFS do the same. Where a filesystem cannot
//! replace an open file, the swap fails and the original is left as it was.

use std::fs::{self, File, OpenOptions};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

/// Deletes the temporary copy unless it was swapped in.
struct TempCopy(Option<PathBuf>);

impl Drop for TempCopy {
    fn drop(&mut self) {
        if let Some(path) = self.0.take() {
            let _ = fs::remove_file(path);
        }
    }
}

/// A hidden name next to `target`: a rename is only atomic within one
/// filesystem. The extension is not an audio one, so a copy left behind by a
/// crash is never picked up by a library scan.
fn temp_path(target: &Path) -> Result<PathBuf, String> {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let dir = target.parent().ok_or("the file has no parent folder")?;
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let n = COUNTER.fetch_add(1, Ordering::Relaxed);
    Ok(dir.join(format!(
        ".neutrino-{}-{nanos:x}-{n}.tmp",
        std::process::id()
    )))
}

/// Runs `edit` on a temporary copy of `path` and, if it succeeds, atomically
/// replaces `path` with the result. `edit` should also check its own output.
///
/// Symlinks are followed, so the link survives and its target is replaced.
/// Permissions, ownership, and extended attributes are kept as far as the
/// system allows. Other hard links to the file keep the old contents.
pub fn edit_copy_and_swap(
    path: &Path,
    edit: impl FnOnce(&Path) -> Result<(), String>,
) -> Result<(), String> {
    let target = fs::canonicalize(path).map_err(|e| format!("{}: {e}", path.display()))?;

    // Replacing a file needs only a writable folder. Ask for write access to
    // the file itself too, so read-only files stay protected.
    OpenOptions::new()
        .write(true)
        .open(&target)
        .map_err(|e| format!("the file cannot be changed: {e}"))?;

    let temp = temp_path(&target)?;
    let mut guard = TempCopy(Some(temp.clone()));
    fs::copy(&target, &temp).map_err(|e| format!("could not make a safe copy to edit: {e}"))?;

    edit(&temp)?;

    copy_attributes(&target, &temp);
    // The data must be on disk before the rename is, or a power loss could
    // leave the new name pointing at missing data.
    OpenOptions::new()
        .write(true)
        .open(&temp)
        .and_then(|f| f.sync_all())
        .map_err(|e| format!("could not finish writing the edited copy: {e}"))?;

    fs::rename(&temp, &target)
        .map_err(|e| format!("could not replace the file, which is unchanged: {e}"))?;
    guard.0 = None;
    sync_parent(&target);
    Ok(())
}

/// Best effort: what `fs::copy` leaves out (it already copies permissions).
#[cfg(unix)]
fn copy_attributes(from: &Path, to: &Path) {
    use std::os::unix::fs::{chown, MetadataExt};

    if let (Ok(old), Ok(new)) = (fs::metadata(from), fs::metadata(to)) {
        if (old.uid(), old.gid()) != (new.uid(), new.gid())
            && chown(to, Some(old.uid()), Some(old.gid())).is_err()
        {
            // Only root may change the owner; keeping the group is often allowed.
            let _ = chown(to, None, Some(old.gid()));
        }
    }
    // File managers store ratings and tags here (for example user.baloo.rating).
    // macOS needs no help: `fs::copy` already copies them there.
    #[cfg(target_os = "linux")]
    if let Ok(names) = xattr::list(from) {
        for name in names {
            if let Ok(Some(value)) = xattr::get(from, &name) {
                let _ = xattr::set(to, &name, &value);
            }
        }
    }
}

#[cfg(not(unix))]
fn copy_attributes(_from: &Path, _to: &Path) {}

/// Makes the rename itself durable. Not possible on Windows, and not worth
/// failing for: the swap has already happened.
fn sync_parent(target: &Path) {
    if cfg!(unix) {
        if let Some(dir) = target.parent().and_then(|d| File::open(d).ok()) {
            let _ = dir.sync_all();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::paths::test_util::TempDir;
    use std::io::Read;

    fn names(dir: &Path) -> Vec<String> {
        let mut v: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        v.sort();
        v
    }

    #[test]
    fn swaps_in_the_edited_copy() {
        let t = TempDir::new("swap-ok");
        let f = t.path().join("a.mp3");
        fs::write(&f, b"old").unwrap();
        edit_copy_and_swap(&f, |tmp| {
            assert_eq!(fs::read(tmp).unwrap(), b"old");
            assert!(!crate::paths::is_audio_path(tmp));
            fs::write(tmp, b"new").map_err(|e| e.to_string())
        })
        .unwrap();
        assert_eq!(fs::read(&f).unwrap(), b"new");
        assert_eq!(names(t.path()), vec!["a.mp3"]);
    }

    #[test]
    fn a_failed_edit_leaves_the_original_and_no_temp_file() {
        let t = TempDir::new("swap-fail");
        let f = t.path().join("a.mp3");
        fs::write(&f, b"old").unwrap();
        let r = edit_copy_and_swap(&f, |tmp| {
            fs::write(tmp, b"half").unwrap();
            Err("disk full".into())
        });
        assert_eq!(r.unwrap_err(), "disk full");
        assert_eq!(fs::read(&f).unwrap(), b"old");
        assert_eq!(names(t.path()), vec!["a.mp3"]);
    }

    /// The case that matters for playback; CI runs this on Windows too.
    #[test]
    fn an_open_reader_keeps_the_old_contents() {
        let t = TempDir::new("swap-open");
        let f = t.path().join("a.mp3");
        fs::write(&f, b"old contents").unwrap();
        let mut reader = File::open(&f).unwrap();
        let mut head = [0u8; 4];
        reader.read_exact(&mut head).unwrap();

        edit_copy_and_swap(&f, |tmp| fs::write(tmp, b"NEW").map_err(|e| e.to_string())).unwrap();

        let mut rest = String::new();
        reader.read_to_string(&mut rest).unwrap();
        assert_eq!(rest, "contents");
        assert_eq!(fs::read(&f).unwrap(), b"NEW");
    }

    #[test]
    fn read_only_files_are_refused() {
        let t = TempDir::new("swap-ro");
        let f = t.path().join("a.mp3");
        fs::write(&f, b"old").unwrap();
        let mut perms = fs::metadata(&f).unwrap().permissions();
        perms.set_readonly(true);
        fs::set_permissions(&f, perms.clone()).unwrap();
        // Root ignores permission bits, so there is nothing to check there.
        if OpenOptions::new().write(true).open(&f).is_err() {
            assert!(edit_copy_and_swap(&f, |_| Ok(())).is_err());
            assert_eq!(fs::read(&f).unwrap(), b"old");
            assert_eq!(names(t.path()), vec!["a.mp3"]);
        }
        // Windows cannot delete read-only files when cleaning up.
        #[allow(clippy::permissions_set_readonly_false)]
        perms.set_readonly(false);
        fs::set_permissions(&f, perms).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn keeps_symlinks_and_permissions() {
        use std::os::unix::fs::PermissionsExt;
        let t = TempDir::new("swap-link");
        let real = t.path().join("real.mp3");
        let link = t.path().join("link.mp3");
        fs::write(&real, b"old").unwrap();
        fs::set_permissions(&real, fs::Permissions::from_mode(0o640)).unwrap();
        std::os::unix::fs::symlink(&real, &link).unwrap();

        edit_copy_and_swap(&link, |tmp| {
            fs::write(tmp, b"new").map_err(|e| e.to_string())
        })
        .unwrap();

        assert!(fs::symlink_metadata(&link).unwrap().is_symlink());
        assert_eq!(fs::read(&real).unwrap(), b"new");
        let mode = fs::metadata(&real).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o640);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn keeps_extended_attributes() {
        let t = TempDir::new("swap-xattr");
        let f = t.path().join("a.mp3");
        fs::write(&f, b"old").unwrap();
        // Not every filesystem supports them.
        if xattr::set(&f, "user.neutrino.test", b"5").is_err() {
            return;
        }
        edit_copy_and_swap(&f, |_| Ok(())).unwrap();
        assert_eq!(
            xattr::get(&f, "user.neutrino.test").unwrap().as_deref(),
            Some(&b"5"[..])
        );
    }
}
