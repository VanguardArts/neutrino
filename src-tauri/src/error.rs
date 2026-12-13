//! Structured errors returned by every Tauri command.
//!
//! Errors cross the IPC boundary as `{ "kind": "...", "message": "..." }` so the
//! frontend can tell a missing file from a decoder failure without parsing
//! strings. Internal modules keep returning `Result<_, String>`; commands attach
//! a [`ErrorKind`] at the boundary.

use std::fmt;

/// Coarse category of a failure, serialized in camelCase.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ErrorKind {
    /// A file or directory that was asked for does not exist (any more).
    NotFound,
    /// The caller sent something invalid (bad path, wrong type, non-finite number…).
    InvalidInput,
    /// A filesystem / OS error other than "not found".
    Io,
    /// The audio could not be decoded or played.
    Decode,
    /// Tags could not be read or written.
    Metadata,
    /// The local SQLite store failed.
    Store,
    /// A bug or an unexpected state (poisoned lock, failed task…).
    Internal,
}

/// The error type every command returns.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct AppError {
    pub kind: ErrorKind,
    pub message: String,
}

pub type CmdResult<T> = Result<T, AppError>;

impl AppError {
    pub fn new(kind: ErrorKind, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
        }
    }

    pub fn not_found(message: impl Into<String>) -> Self {
        Self::new(ErrorKind::NotFound, message)
    }

    pub fn invalid(message: impl Into<String>) -> Self {
        Self::new(ErrorKind::InvalidInput, message)
    }

    pub fn io(message: impl Into<String>) -> Self {
        Self::new(ErrorKind::Io, message)
    }

    pub fn decode(message: impl Into<String>) -> Self {
        Self::new(ErrorKind::Decode, message)
    }

    pub fn metadata(message: impl Into<String>) -> Self {
        Self::new(ErrorKind::Metadata, message)
    }

    pub fn store(message: impl Into<String>) -> Self {
        Self::new(ErrorKind::Store, message)
    }

    pub fn internal(message: impl Into<String>) -> Self {
        Self::new(ErrorKind::Internal, message)
    }

    /// Maps a `std::io::Error` for `what` (usually a path) to `NotFound` or `Io`.
    pub fn from_io(err: &std::io::Error, what: &str) -> Self {
        if err.kind() == std::io::ErrorKind::NotFound {
            Self::not_found(format!("{what} does not exist"))
        } else {
            Self::io(format!("{what}: {err}"))
        }
    }

    /// For a poisoned mutex.
    pub fn poisoned(what: &str) -> Self {
        Self::internal(format!("{what} lock poisoned"))
    }
}

impl fmt::Display for AppError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for AppError {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serializes_as_kind_and_message() {
        let e = AppError::not_found("x.flac does not exist");
        let json = serde_json::to_string(&e).unwrap();
        assert_eq!(
            json,
            r#"{"kind":"notFound","message":"x.flac does not exist"}"#
        );
        let e = AppError::invalid("bad");
        assert!(serde_json::to_string(&e)
            .unwrap()
            .contains(r#""kind":"invalidInput""#));
    }

    #[test]
    fn from_io_distinguishes_not_found() {
        let nf = std::io::Error::from(std::io::ErrorKind::NotFound);
        assert_eq!(AppError::from_io(&nf, "a").kind, ErrorKind::NotFound);
        let pd = std::io::Error::from(std::io::ErrorKind::PermissionDenied);
        let e = AppError::from_io(&pd, "a");
        assert_eq!(e.kind, ErrorKind::Io);
        assert!(e.message.starts_with("a: "));
    }

    #[test]
    fn display_is_the_message() {
        assert_eq!(AppError::decode("boom").to_string(), "boom");
    }
}
