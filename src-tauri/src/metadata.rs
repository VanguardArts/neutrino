//! Audio metadata and album-art reading via `lofty`.
//!
//! `lofty` reads tags (title/artist/album/genre/year/track) and embedded cover
//! art from MP3/FLAC/OGG/MP4/AAC/WAV and more, plus duration/channels from the
//! stream properties — all without a media library dependency.

use std::fs;
use std::path::{Path, PathBuf};

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use lofty::file::{AudioFile, TaggedFileExt};
use lofty::picture::PictureType;
use lofty::tag::Accessor;

/// Extensions Neutrino will scan and attempt to read.
pub const AUDIO_EXTENSIONS: &[&str] = &[
    "mp3", "flac", "ogg", "oga", "opus", "m4a", "mp4", "m4b", "aac", "wav", "aif", "aiff", "wv",
    "ape", "caf",
];

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    pub path: String,
    pub file_name: String,
    pub title: String,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub genre: Option<String>,
    pub year: Option<u32>,
    pub track_number: Option<u32>,
    pub duration_secs: f64,
}

fn is_audio(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| AUDIO_EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

/// Recursively collects audio files under `dir`. Unreadable entries are skipped.
pub fn collect_audio_files(dir: &Path, out: &mut Vec<PathBuf>) -> Result<(), String> {
    let mut stack = vec![dir.to_path_buf()];
    while let Some(current) = stack.pop() {
        let entries = match fs::read_dir(&current) {
            Ok(e) => e,
            Err(_) => continue,
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                stack.push(path);
            } else if is_audio(&path) {
                out.push(path);
            }
        }
    }
    Ok(())
}

fn first_string(value: Option<&str>) -> Option<String> {
    value.map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

/// Reads a single track's metadata. Falls back to the file name for the title.
pub fn read_track(path: &Path) -> Track {
    let file_name = path
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_string_lossy().into_owned());

    let (title, artist, album, genre, year, track_number, duration) =
        match lofty::read_from_path(path) {
            Ok(tagged) => {
                let tag = tagged.primary_tag().or_else(|| tagged.first_tag());
                let title = tag.and_then(|t| t.title()).map(|s| s.into_owned());
                let artist = tag.and_then(|t| t.artist()).map(|s| s.into_owned());
                let album = tag.and_then(|t| t.album()).map(|s| s.into_owned());
                let genre = tag.and_then(|t| t.genre()).map(|s| s.into_owned());
                let year = tag.and_then(|t| t.year());
                let track_number = tag.and_then(|t| t.track());
                let duration = tagged.properties().duration();
                (title, artist, album, genre, year, track_number, duration)
            }
            Err(_) => (None, None, None, None, None, None, std::time::Duration::ZERO),
        };

    Track {
        path: path.to_string_lossy().into_owned(),
        file_name,
        title: first_string(title.as_deref()).unwrap_or_else(|| fallback_title(path)),
        artist: first_string(artist.as_deref()),
        album: first_string(album.as_deref()),
        genre: first_string(genre.as_deref()),
        year,
        track_number,
        duration_secs: duration.as_secs_f64(),
    }
}

fn fallback_title(path: &Path) -> String {
    path.file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "Unknown".to_string())
}

/// Returns the embedded cover art as a `data:` URL (base64), if present.
pub fn read_artwork(path: &str) -> Result<Option<String>, String> {
    let tagged = lofty::read_from_path(path).map_err(|e| e.to_string())?;
    let tag = match tagged.primary_tag().or_else(|| tagged.first_tag()) {
        Some(t) => t,
        None => return Ok(None),
    };
    let pictures = tag.pictures();
    let picture = pictures
        .iter()
        .find(|p| p.pic_type() == PictureType::CoverFront)
        .or_else(|| pictures.first());

    let Some(picture) = picture else { return Ok(None) };
    let data = picture.data();
    if data.is_empty() {
        return Ok(None);
    }
    let mime = mime_from_bytes(data);
    let encoded = STANDARD.encode(data);
    Ok(Some(format!("data:{mime};base64,{encoded}")))
}

fn mime_from_bytes(data: &[u8]) -> &'static str {
    if data.len() >= 8 && &data[..8] == b"\x89PNG\r\n\x1a\n" {
        "image/png"
    } else if data.len() >= 3 && &data[..3] == b"\xff\xd8\xff" {
        "image/jpeg"
    } else if data.len() >= 4 && &data[..4] == b"GIF8" {
        "image/gif"
    } else {
        "image/jpeg"
    }
}

/// Scans a directory tree and returns all tracks, sorted by path.
pub fn scan_folder(dir: &str) -> Result<Vec<Track>, String> {
    let root = PathBuf::from(dir);
    let mut files = Vec::new();
    collect_audio_files(&root, &mut files)?;
    files.sort();

    let tracks = files.iter().map(|p| read_track(p)).collect();
    Ok(tracks)
}
