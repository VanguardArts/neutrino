//! Small text files that sit next to music: playlists and lyrics.

use std::fs;
use std::io::Read;
use std::path::Path;

use crate::error::AppError;

/// Reads a text file of at most `max` bytes.
pub fn read(path: &Path, max: u64) -> Result<String, AppError> {
    let name = path.to_string_lossy();
    let file = fs::File::open(path).map_err(|e| AppError::from_io(&e, &name))?;
    let mut bytes = Vec::new();
    file.take(max + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| AppError::from_io(&e, &name))?;
    if bytes.len() as u64 > max {
        return Err(AppError::invalid(format!("{name} is too large")));
    }
    Ok(decode(&bytes))
}

/// UTF-8, UTF-16 with a byte order mark, or else Latin-1, which older programs
/// wrote.
pub fn decode(bytes: &[u8]) -> String {
    let utf16 = |bytes: &[u8], read: fn([u8; 2]) -> u16| {
        let units: Vec<u16> = bytes.chunks_exact(2).map(|b| read([b[0], b[1]])).collect();
        String::from_utf16_lossy(&units)
    };
    match bytes {
        [0xEF, 0xBB, 0xBF, rest @ ..] => String::from_utf8_lossy(rest).into_owned(),
        [0xFF, 0xFE, rest @ ..] => utf16(rest, u16::from_le_bytes),
        [0xFE, 0xFF, rest @ ..] => utf16(rest, u16::from_be_bytes),
        _ => match std::str::from_utf8(bytes) {
            Ok(s) => s.to_string(),
            Err(_) => bytes.iter().map(|&b| b as char).collect(),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::paths::test_util::TempDir;

    #[test]
    fn decodes_common_encodings() {
        assert_eq!(decode("Björk".as_bytes()), "Björk");
        assert_eq!(decode(b"\xEF\xBB\xBFa"), "a");
        assert_eq!(decode(b"Bj\xF6rk"), "Björk");
        assert_eq!(decode(b"\xFF\xFEa\0\xF6\0"), "aö");
        assert_eq!(decode(b"\xFE\xFF\0a"), "a");
    }

    #[test]
    fn refuses_large_files() {
        let t = TempDir::new("text-size");
        let f = t.path().join("a.lrc");
        fs::write(&f, "12345").unwrap();
        assert_eq!(read(&f, 5).unwrap(), "12345");
        assert!(read(&f, 4).is_err());
    }
}
