//! Audio metadata and album-art reading via `lofty`.
//!
//! `lofty` reads tags (title/artist/album/genre/year/track) and embedded cover
//! art from MP3/FLAC/OGG/MP4/AAC/WAV and more, plus duration/channels from the
//! stream properties — all without a media library dependency.

use std::fs;
use std::path::{Path, PathBuf};

use base64::engine::general_purpose::STANDARD;
use base64::Engine as _;
use lofty::config::WriteOptions;
use lofty::file::{AudioFile, TaggedFileExt};
use lofty::picture::PictureType;
use lofty::tag::{Accessor, ItemKey, ItemValue, Tag, TagExt};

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
    value
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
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
            Err(_) => (
                None,
                None,
                None,
                None,
                None,
                None,
                std::time::Duration::ZERO,
            ),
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

/// A single embedded tag item, surfaced read-only in the metadata viewer.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TagField {
    pub key: String,
    pub value: String,
    /// True when the value is binary (e.g. embedded art) and not editable text.
    pub binary: bool,
}

/// The standard, user-editable tag fields. Empty strings mean "clear this tag".
#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EditableTags {
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub artist: String,
    #[serde(default)]
    pub album_artist: String,
    #[serde(default)]
    pub album: String,
    #[serde(default)]
    pub genre: String,
    /// "2024" — parsed to a u32 on write; empty clears it.
    #[serde(default)]
    pub year: String,
    /// "3" or "3/12" — track number/total; empty clears both.
    #[serde(default)]
    pub track: String,
    /// "1" or "1/2" — disc number/total; empty clears both.
    #[serde(default)]
    pub disc: String,
    #[serde(default)]
    pub composer: String,
    #[serde(default)]
    pub comment: String,
}

/// Everything the metadata panel needs: technical details, every embedded field
/// (for the read-only viewer), and the editable standard fields.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackMetadata {
    pub format: String,
    pub sample_rate: Option<u32>,
    pub bit_rate: Option<u32>,
    pub bit_depth: Option<u8>,
    pub channels: Option<u8>,
    pub file_size_bytes: u64,
    pub fields: Vec<TagField>,
    pub editable: EditableTags,
}

fn format_label(path: &Path) -> String {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "mp3" => "MP3".to_string(),
        "flac" => "FLAC".to_string(),
        "ogg" | "oga" => "Ogg Vorbis".to_string(),
        "opus" => "Opus".to_string(),
        "m4a" | "mp4" | "m4b" => "MPEG-4 (AAC)".to_string(),
        "aac" => "AAC".to_string(),
        "wav" => "WAV".to_string(),
        "aif" | "aiff" => "AIFF".to_string(),
        "wv" => "WavPack".to_string(),
        "ape" => "Monkey's Audio".to_string(),
        "caf" => "CAF".to_string(),
        _ => ext.to_uppercase(),
    }
}

fn value_display(v: &ItemValue) -> (String, bool) {
    match v {
        ItemValue::Text(s) | ItemValue::Locator(s) => (s.clone(), false),
        ItemValue::Binary(b) => (format!("({} bytes)", b.len()), true),
    }
}

/// Reads full metadata for one file: technical details + all tag items.
pub fn read_metadata(path: &str) -> Result<TrackMetadata, String> {
    let p = Path::new(path);
    let tagged = lofty::read_from_path(p).map_err(|e| e.to_string())?;
    let props = tagged.properties();

    let file_size_bytes = std::fs::metadata(p).map(|m| m.len()).unwrap_or(0);

    let tag = tagged.primary_tag().or_else(|| tagged.first_tag());

    let fields = tag
        .map(|t| {
            t.items()
                .map(|item| {
                    let (value, binary) = value_display(item.value());
                    TagField {
                        key: format!("{:?}", item.key()),
                        value,
                        binary,
                    }
                })
                .collect()
        })
        .unwrap_or_default();

    let editable = EditableTags {
        title: tag
            .and_then(|t| t.title())
            .map(|s| s.into_owned())
            .unwrap_or_default(),
        artist: tag
            .and_then(|t| t.artist())
            .map(|s| s.into_owned())
            .unwrap_or_default(),
        album_artist: tag
            .and_then(|t| t.get_string(&ItemKey::AlbumArtist))
            .unwrap_or_default()
            .to_string(),
        album: tag
            .and_then(|t| t.album())
            .map(|s| s.into_owned())
            .unwrap_or_default(),
        genre: tag
            .and_then(|t| t.genre())
            .map(|s| s.into_owned())
            .unwrap_or_default(),
        year: tag
            .and_then(|t| t.year())
            .map(|y| y.to_string())
            .unwrap_or_default(),
        track: match (
            tag.and_then(|t| t.track()),
            tag.and_then(|t| t.track_total()),
        ) {
            (Some(n), Some(t)) => format!("{n}/{t}"),
            (Some(n), None) => n.to_string(),
            _ => String::new(),
        },
        disc: match (tag.and_then(|t| t.disk()), tag.and_then(|t| t.disk_total())) {
            (Some(n), Some(t)) => format!("{n}/{t}"),
            (Some(n), None) => n.to_string(),
            _ => String::new(),
        },
        composer: tag
            .and_then(|t| t.get_string(&ItemKey::Composer))
            .unwrap_or_default()
            .to_string(),
        comment: tag
            .and_then(|t| t.comment())
            .map(|s| s.into_owned())
            .unwrap_or_default(),
    };

    Ok(TrackMetadata {
        format: format_label(p),
        sample_rate: props.sample_rate(),
        bit_rate: props.audio_bitrate(),
        bit_depth: props.bit_depth(),
        channels: props.channels(),
        file_size_bytes,
        fields,
        editable,
    })
}

/// "3" or "3/12" → (track, total).
fn parse_pair(s: &str) -> Option<(u32, Option<u32>)> {
    let s = s.trim();
    if s.is_empty() {
        return None;
    }
    if let Some((n, t)) = s.split_once('/') {
        let n = n.trim().parse::<u32>().ok()?;
        let t = t.trim().parse::<u32>().ok()?;
        Some((n, Some(t)))
    } else {
        s.parse::<u32>().ok().map(|n| (n, None))
    }
}

/// Applies tag edits in place and writes them back to the file. Empty string
/// fields clear their tag; numeric fields that fail to parse are left as-is.
pub fn write_metadata(path: &str, edits: EditableTags) -> Result<(), String> {
    let p = Path::new(path);
    let mut tagged = lofty::read_from_path(p).map_err(|e| e.to_string())?;

    // Ensure at least one writable tag exists; if the file has none, create the
    // format's primary tag type and write it on save.
    if tagged.primary_tag().is_none() && tagged.first_tag().is_none() {
        tagged.insert_tag(Tag::new(tagged.primary_tag_type()));
    }

    let tag = match tagged.primary_tag_mut() {
        Some(t) => t,
        None => match tagged.first_tag_mut() {
            Some(t) => t,
            None => return Err("this format has no writable tag".to_string()),
        },
    };

    // Text fields — set when non-empty, clear when empty.
    if edits.title.trim().is_empty() {
        tag.remove_title();
    } else {
        tag.set_title(edits.title.trim().to_string());
    }
    if edits.artist.trim().is_empty() {
        tag.remove_artist();
    } else {
        tag.set_artist(edits.artist.trim().to_string());
    }
    if edits.album.trim().is_empty() {
        tag.remove_album();
    } else {
        tag.set_album(edits.album.trim().to_string());
    }
    if edits.genre.trim().is_empty() {
        tag.remove_genre();
    } else {
        tag.set_genre(edits.genre.trim().to_string());
    }
    if edits.comment.trim().is_empty() {
        tag.remove_comment();
    } else {
        tag.set_comment(edits.comment.trim().to_string());
    }

    // Album artist and composer are not in the standard Accessor set.
    if edits.album_artist.trim().is_empty() {
        tag.remove_key(&ItemKey::AlbumArtist);
    } else {
        tag.insert_text(ItemKey::AlbumArtist, edits.album_artist.trim().to_string());
    }
    if edits.composer.trim().is_empty() {
        tag.remove_key(&ItemKey::Composer);
    } else {
        tag.insert_text(ItemKey::Composer, edits.composer.trim().to_string());
    }

    // Year.
    if edits.year.trim().is_empty() {
        tag.remove_year();
    } else if let Ok(y) = edits.year.trim().parse::<u32>() {
        tag.set_year(y);
    }

    // Track number/total.
    if edits.track.trim().is_empty() {
        tag.remove_track();
        tag.remove_track_total();
    } else if let Some((n, total)) = parse_pair(&edits.track) {
        tag.set_track(n);
        match total {
            Some(t) => tag.set_track_total(t),
            None => tag.remove_track_total(),
        }
    }

    // Disc number/total.
    if edits.disc.trim().is_empty() {
        tag.remove_disk();
        tag.remove_disk_total();
    } else if let Some((n, total)) = parse_pair(&edits.disc) {
        tag.set_disk(n);
        match total {
            Some(t) => tag.set_disk_total(t),
            None => tag.remove_disk_total(),
        }
    }

    tag.save_to_path(p, WriteOptions::default())
        .map_err(|e| e.to_string())
}

/// Extracts the embedded cover art as raw bytes plus a file extension.
fn embedded_artwork(path: &str) -> Result<Option<(Vec<u8>, &'static str)>, String> {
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

    let Some(picture) = picture else {
        return Ok(None);
    };
    let data = picture.data().to_vec();
    if data.is_empty() {
        return Ok(None);
    }
    let ext = match mime_from_bytes(&data) {
        "image/png" => "png",
        "image/gif" => "gif",
        _ => "jpg",
    };
    Ok(Some((data, ext)))
}

/// Returns the embedded cover art as a `data:` URL (base64), if present.
pub fn read_artwork(path: &str) -> Result<Option<String>, String> {
    let Some((data, _)) = embedded_artwork(path)? else {
        return Ok(None);
    };
    let mime = mime_from_bytes(&data);
    let encoded = STANDARD.encode(&data);
    Ok(Some(format!("data:{mime};base64,{encoded}")))
}

/// Returns the embedded cover art as raw bytes plus a file extension, if
/// present. Used to materialize artwork for the OS media widget.
pub fn read_artwork_bytes(path: &str) -> Result<Option<(Vec<u8>, &'static str)>, String> {
    embedded_artwork(path)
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

/// ReplayGain values present on a track, read from its tags.
#[derive(Debug, Clone, Copy, Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplayGainInfo {
    pub track_gain_db: Option<f32>,
    pub album_gain_db: Option<f32>,
}

/// Parses a ReplayGain tag value such as `"-7.20 dB"`, `"+1.5dB"`, or `"0.0"`
/// down to its leading float. Returns `None` when there is no numeric prefix.
fn parse_replay_gain_db(value: &str) -> Option<f32> {
    let s = value.trim();
    let end = s
        .char_indices()
        .find(|(_, c)| !(c.is_ascii_digit() || matches!(c, '-' | '+' | '.')))
        .map(|(i, _)| i)
        .unwrap_or(s.len());
    s[..end].trim().parse::<f32>().ok()
}

/// Reads the ReplayGain track/album gain tags from a file, if present.
pub fn read_replay_gain(path: &str) -> Result<ReplayGainInfo, String> {
    let tagged = lofty::read_from_path(Path::new(path)).map_err(|e| e.to_string())?;
    let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag()) else {
        return Ok(ReplayGainInfo::default());
    };
    let track_gain_db = tag
        .get_string(&ItemKey::ReplayGainTrackGain)
        .and_then(parse_replay_gain_db);
    let album_gain_db = tag
        .get_string(&ItemKey::ReplayGainAlbumGain)
        .and_then(parse_replay_gain_db);
    Ok(ReplayGainInfo {
        track_gain_db,
        album_gain_db,
    })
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
