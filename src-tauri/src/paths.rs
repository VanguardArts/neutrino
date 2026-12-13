//! Path validation for every command that receives a path from the webview.
//!
//! Custom Tauri commands are not covered by capability scopes, so these
//! checks are the boundary. A path must be absolute and must canonicalize to
//! an existing entry of the expected kind. For audio files, both the path as
//! given and its canonical target must have a supported audio extension, so a
//! symlink named `song.mp3` that points at some other file is rejected.
//!
//! The functions return the **path as given**, not the canonical one. The
//! frontend uses track paths as identities (the scan results, the playlist
//! entries, and `PlayerState::path` must all compare equal). Canonicalizing
//! would change that identity for libraries reached through a symlink, and
//! would add the `\\?\` prefix on Windows.

use std::fs;
use std::path::{Path, PathBuf};

use crate::error::AppError;

/// Extensions Neutrino will scan and attempt to read.
pub const AUDIO_EXTENSIONS: &[&str] = &[
    "mp3", "flac", "ogg", "oga", "opus", "m4a", "mp4", "m4b", "aac", "wav", "aif", "aiff", "wv",
    "ape", "caf",
];

/// True when `path` has a supported audio extension (case-insensitive).
pub fn is_audio_path(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| AUDIO_EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

fn require_absolute(raw: &str) -> Result<&Path, AppError> {
    if raw.trim().is_empty() {
        return Err(AppError::invalid("empty path"));
    }
    let path = Path::new(raw);
    if !path.is_absolute() {
        return Err(AppError::invalid(format!("path must be absolute: {raw}")));
    }
    Ok(path)
}

/// Validates that `raw` names an existing, supported audio file.
pub fn resolve_audio_file(raw: &str) -> Result<PathBuf, AppError> {
    let path = require_absolute(raw)?;
    if !is_audio_path(path) {
        return Err(AppError::invalid(format!(
            "not a supported audio file: {raw}"
        )));
    }
    let canonical = fs::canonicalize(path).map_err(|e| AppError::from_io(&e, raw))?;
    if !is_audio_path(&canonical) {
        return Err(AppError::invalid(format!(
            "{raw} points to a file that is not a supported audio file"
        )));
    }
    let meta = fs::metadata(&canonical).map_err(|e| AppError::from_io(&e, raw))?;
    if !meta.is_file() {
        return Err(AppError::invalid(format!("not a file: {raw}")));
    }
    Ok(path.to_path_buf())
}

/// Validates that `raw` names an existing directory.
pub fn resolve_dir(raw: &str) -> Result<PathBuf, AppError> {
    let path = require_absolute(raw)?;
    let meta = fs::metadata(path).map_err(|e| AppError::from_io(&e, raw))?;
    if !meta.is_dir() {
        return Err(AppError::invalid(format!("not a folder: {raw}")));
    }
    Ok(path.to_path_buf())
}

/// Makes a command-line argument absolute against `cwd`. Files passed as
/// `neutrino song.mp3` from a terminal are relative to *that* process's
/// working directory, which for a second instance is not ours.
pub fn absolutize(arg: &str, cwd: &Path) -> PathBuf {
    let p = Path::new(arg);
    if p.is_absolute() {
        p.to_path_buf()
    } else {
        cwd.join(p)
    }
}

#[cfg(test)]
pub(crate) mod test_util {
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};

    /// A unique, empty temp directory, removed on drop.
    pub struct TempDir(pub PathBuf);

    impl TempDir {
        pub fn new(tag: &str) -> Self {
            static N: AtomicU64 = AtomicU64::new(0);
            let dir = std::env::temp_dir().join(format!(
                "neutrino-test-{tag}-{}-{}",
                std::process::id(),
                N.fetch_add(1, Ordering::Relaxed)
            ));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }

        pub fn path(&self) -> &std::path::Path {
            &self.0
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::test_util::TempDir;
    use super::*;
    use crate::error::ErrorKind;

    #[test]
    fn audio_extension_matching_is_case_insensitive() {
        assert!(is_audio_path(Path::new("/a/b.FLAC")));
        assert!(is_audio_path(Path::new("x.opus")));
        assert!(!is_audio_path(Path::new("/a/b.txt")));
        assert!(!is_audio_path(Path::new("/a/flac")));
    }

    #[test]
    fn resolve_audio_file_accepts_existing_audio_and_keeps_the_given_path() {
        let t = TempDir::new("paths-ok");
        let f = t.path().join("song.mp3");
        std::fs::write(&f, b"x").unwrap();
        let got = resolve_audio_file(f.to_str().unwrap()).unwrap();
        assert_eq!(got, f);
    }

    #[test]
    fn resolve_audio_file_rejects_bad_inputs() {
        let t = TempDir::new("paths-bad");
        let missing = t.path().join("gone.flac");
        let e = resolve_audio_file(missing.to_str().unwrap()).unwrap_err();
        assert_eq!(e.kind, ErrorKind::NotFound);

        let txt = t.path().join("notes.txt");
        std::fs::write(&txt, b"x").unwrap();
        let e = resolve_audio_file(txt.to_str().unwrap()).unwrap_err();
        assert_eq!(e.kind, ErrorKind::InvalidInput);

        let dir = t.path().join("album.flac");
        std::fs::create_dir(&dir).unwrap();
        let e = resolve_audio_file(dir.to_str().unwrap()).unwrap_err();
        assert_eq!(e.kind, ErrorKind::InvalidInput);

        assert_eq!(
            resolve_audio_file("relative/song.mp3").unwrap_err().kind,
            ErrorKind::InvalidInput
        );
        assert_eq!(
            resolve_audio_file("  ").unwrap_err().kind,
            ErrorKind::InvalidInput
        );
    }

    #[cfg(unix)]
    #[test]
    fn resolve_audio_file_rejects_symlink_to_non_audio() {
        let t = TempDir::new("paths-link");
        let secret = t.path().join("secret.txt");
        std::fs::write(&secret, b"x").unwrap();
        let link = t.path().join("song.mp3");
        std::os::unix::fs::symlink(&secret, &link).unwrap();
        let e = resolve_audio_file(link.to_str().unwrap()).unwrap_err();
        assert_eq!(e.kind, ErrorKind::InvalidInput);
    }

    #[test]
    fn resolve_dir_checks_kind() {
        let t = TempDir::new("paths-dir");
        assert!(resolve_dir(t.path().to_str().unwrap()).is_ok());
        let f = t.path().join("a.mp3");
        std::fs::write(&f, b"x").unwrap();
        assert_eq!(
            resolve_dir(f.to_str().unwrap()).unwrap_err().kind,
            ErrorKind::InvalidInput
        );
        assert_eq!(
            resolve_dir(t.path().join("nope").to_str().unwrap())
                .unwrap_err()
                .kind,
            ErrorKind::NotFound
        );
    }

    #[test]
    fn absolutize_joins_relative_args() {
        let cwd = std::env::temp_dir();
        assert_eq!(absolutize("a.mp3", &cwd), cwd.join("a.mp3"));
        let abs = cwd.join("b.mp3");
        assert_eq!(
            absolutize(abs.to_str().unwrap(), Path::new("/elsewhere")),
            abs
        );
    }
}
