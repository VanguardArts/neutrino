//! Audio metadata and album-art reading via `lofty`.
//!
//! `lofty` reads tags (title/artist/album/genre/year/track) and embedded cover
//! art from MP3/FLAC/OGG/MP4/AAC/WAV and more, plus duration/channels from the
//! stream properties — all without a media library dependency.

use std::collections::HashSet;
use std::fs::{self, File};
use std::io::BufReader;
use std::path::{Path, PathBuf};

use base64::engine::general_purpose::STANDARD;
use base64::Engine as _;
use lofty::config::WriteOptions;
use lofty::file::{AudioFile, FileType, TaggedFileExt};
use lofty::picture::PictureType;
use lofty::probe::Probe;
use lofty::tag::{Accessor, ItemKey, ItemValue, Tag, TagExt};

use crate::paths::is_audio_path as is_audio;
use crate::safe_write::edit_copy_and_swap;

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    pub path: String,
    pub file_name: String,
    pub title: String,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub album_artist: Option<String>,
    pub genre: Option<String>,
    pub year: Option<u32>,
    pub track_number: Option<u32>,
    pub disc_number: Option<u32>,
    pub duration_secs: f64,
}

/// Recursively collects audio files under `dir`. Unreadable entries are skipped.
///
/// Symlinked directories are followed, but each directory is entered at most
/// once (by canonical path), so a link back to an ancestor cannot make the
/// scan loop forever.
pub fn collect_audio_files(dir: &Path, out: &mut Vec<PathBuf>) -> Result<(), String> {
    let mut visited: HashSet<PathBuf> = HashSet::new();
    let mut stack = vec![dir.to_path_buf()];
    while let Some(current) = stack.pop() {
        // A directory that cannot be canonicalized (vanished mid-scan,
        // permission denied) is skipped like any other unreadable entry.
        let Ok(canonical) = fs::canonicalize(&current) else {
            continue;
        };
        if !visited.insert(canonical) {
            continue;
        }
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

    let mut track = Track {
        path: path.to_string_lossy().into_owned(),
        file_name,
        title: fallback_title(path),
        artist: None,
        album: None,
        album_artist: None,
        genre: None,
        year: None,
        track_number: None,
        disc_number: None,
        duration_secs: 0.0,
    };
    let Ok(tagged) = lofty::read_from_path(path) else {
        return track;
    };
    track.duration_secs = tagged.properties().duration().as_secs_f64();
    if let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag()) {
        if let Some(title) = first_string(tag.title().as_deref()) {
            track.title = title;
        }
        track.artist = first_string(tag.artist().as_deref());
        track.album = first_string(tag.album().as_deref());
        track.album_artist = first_string(tag.get_string(&ItemKey::AlbumArtist));
        track.genre = first_string(tag.genre().as_deref());
        track.year = tag.year();
        track.track_number = tag.track();
        track.disc_number = tag.disk();
    }
    track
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

/// Changes to some of a file's tags. `None` leaves a tag alone; an empty string
/// clears it.
#[derive(Debug, Clone, Default, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct TagChanges {
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album_artist: Option<String>,
    pub album: Option<String>,
    pub genre: Option<String>,
    pub year: Option<String>,
    pub track: Option<String>,
    pub disc: Option<String>,
    pub composer: Option<String>,
    pub comment: Option<String>,
}

impl From<EditableTags> for TagChanges {
    fn from(t: EditableTags) -> Self {
        Self {
            title: Some(t.title),
            artist: Some(t.artist),
            album_artist: Some(t.album_artist),
            album: Some(t.album),
            genre: Some(t.genre),
            year: Some(t.year),
            track: Some(t.track),
            disc: Some(t.disc),
            composer: Some(t.composer),
            comment: Some(t.comment),
        }
    }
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

/// Checks that a just-written file still reads as `file_type` audio.
fn verify_written(path: &Path, file_type: FileType, had_audio: bool) -> Result<(), String> {
    let file = File::open(path).map_err(|e| e.to_string())?;
    let tagged = Probe::with_file_type(BufReader::new(file), file_type)
        .read()
        .map_err(|e| format!("the edited copy could not be read back: {e}"))?;
    if had_audio && tagged.properties().duration().is_zero() {
        return Err("the edited copy lost its audio".to_string());
    }
    Ok(())
}

/// Applies tag changes and writes them back to the file. Empty strings clear
/// their tag; numeric fields that fail to parse are left as-is.
///
/// The tags are written to a temporary copy that is checked and then swapped
/// in, so a failure leaves the original untouched, and playback of the same
/// file carries on undisturbed (see [`crate::safe_write`]).
pub fn write_metadata(path: &str, changes: impl Into<TagChanges>) -> Result<(), String> {
    let changes: TagChanges = changes.into();
    let p = Path::new(path);
    let mut tagged = lofty::read_from_path(p).map_err(|e| e.to_string())?;

    let file_type = tagged.file_type();
    let had_audio = !tagged.properties().duration().is_zero();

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

    // Album artist and composer are not in the standard Accessor set.
    let texts = [
        (&changes.title, ItemKey::TrackTitle),
        (&changes.artist, ItemKey::TrackArtist),
        (&changes.album_artist, ItemKey::AlbumArtist),
        (&changes.album, ItemKey::AlbumTitle),
        (&changes.genre, ItemKey::Genre),
        (&changes.composer, ItemKey::Composer),
        (&changes.comment, ItemKey::Comment),
    ];
    for (value, key) in texts {
        match value.as_deref().map(str::trim) {
            None => {}
            Some("") => tag.remove_key(&key),
            Some(text) => {
                tag.insert_text(key, text.to_string());
            }
        }
    }

    match changes.year.as_deref().map(str::trim) {
        None => {}
        Some("") => tag.remove_year(),
        Some(year) => {
            if let Ok(y) = year.parse() {
                tag.set_year(y);
            }
        }
    }

    // Track and disc: number, or number/total.
    match changes.track.as_deref().map(str::trim) {
        None => {}
        Some("") => {
            tag.remove_track();
            tag.remove_track_total();
        }
        Some(track) => {
            if let Some((n, total)) = parse_pair(track) {
                tag.set_track(n);
                match total {
                    Some(t) => tag.set_track_total(t),
                    None => tag.remove_track_total(),
                }
            }
        }
    }
    match changes.disc.as_deref().map(str::trim) {
        None => {}
        Some("") => {
            tag.remove_disk();
            tag.remove_disk_total();
        }
        Some(disc) => {
            if let Some((n, total)) = parse_pair(disc) {
                tag.set_disk(n);
                match total {
                    Some(t) => tag.set_disk_total(t),
                    None => tag.remove_disk_total(),
                }
            }
        }
    }

    edit_copy_and_swap(p, |copy| {
        tag.save_to_path(copy, WriteOptions::default())
            .map_err(|e| e.to_string())?;
        verify_written(copy, file_type, had_audio)
    })
}

/// The lyrics stored in a file's tags, plain or with LRC time stamps.
pub fn read_lyrics(path: &Path) -> Result<Option<String>, String> {
    let tagged = lofty::read_from_path(path).map_err(|e| e.to_string())?;
    let found = tagged
        .tags()
        .iter()
        .flat_map(|t| t.items())
        .filter(|item| match item.key() {
            ItemKey::Lyrics => true,
            // Names some taggers use in FLAC and Ogg files.
            ItemKey::Unknown(name) => {
                name.eq_ignore_ascii_case("UNSYNCEDLYRICS")
                    || name.eq_ignore_ascii_case("SYNCEDLYRICS")
            }
            _ => false,
        })
        .filter_map(|item| item.value().text())
        .find(|text| !text.trim().is_empty())
        .map(str::to_string);
    Ok(found)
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::paths::test_util::TempDir;

    /// A tiny valid 8 kHz mono 16-bit WAV (0.1 s of silence).
    fn tiny_wav() -> Vec<u8> {
        let data = vec![0u8; 1600];
        let mut wav = Vec::new();
        wav.extend_from_slice(b"RIFF");
        wav.extend_from_slice(&(36 + data.len() as u32).to_le_bytes());
        wav.extend_from_slice(b"WAVEfmt ");
        wav.extend_from_slice(&16u32.to_le_bytes());
        wav.extend_from_slice(&1u16.to_le_bytes());
        wav.extend_from_slice(&1u16.to_le_bytes());
        wav.extend_from_slice(&8000u32.to_le_bytes());
        wav.extend_from_slice(&16000u32.to_le_bytes());
        wav.extend_from_slice(&2u16.to_le_bytes());
        wav.extend_from_slice(&16u16.to_le_bytes());
        wav.extend_from_slice(b"data");
        wav.extend_from_slice(&(data.len() as u32).to_le_bytes());
        wav.extend_from_slice(&data);
        wav
    }

    #[test]
    fn parse_pair_handles_number_and_total() {
        assert_eq!(parse_pair("3"), Some((3, None)));
        assert_eq!(parse_pair(" 3 / 12 "), Some((3, Some(12))));
        assert_eq!(parse_pair(""), None);
        assert_eq!(parse_pair("a/2"), None);
        assert_eq!(parse_pair("2/b"), None);
        assert_eq!(parse_pair("-1"), None);
    }

    #[test]
    fn parse_replay_gain_db_variants() {
        assert_eq!(parse_replay_gain_db("-7.20 dB"), Some(-7.2));
        assert_eq!(parse_replay_gain_db("+1.5dB"), Some(1.5));
        assert_eq!(parse_replay_gain_db("0.0"), Some(0.0));
        assert_eq!(parse_replay_gain_db("  -3 db  "), Some(-3.0));
        assert_eq!(parse_replay_gain_db("dB"), None);
        assert_eq!(parse_replay_gain_db(""), None);
        assert_eq!(parse_replay_gain_db("--1"), None);
    }

    #[test]
    fn mime_sniffing() {
        assert_eq!(mime_from_bytes(b"\x89PNG\r\n\x1a\nrest"), "image/png");
        assert_eq!(mime_from_bytes(b"\xff\xd8\xff\xe0"), "image/jpeg");
        assert_eq!(mime_from_bytes(b"GIF89a"), "image/gif");
        assert_eq!(mime_from_bytes(b"??"), "image/jpeg"); // default
        assert_eq!(mime_from_bytes(b""), "image/jpeg");
    }

    #[test]
    fn format_labels() {
        assert_eq!(format_label(Path::new("a.FLAC")), "FLAC");
        assert_eq!(format_label(Path::new("a.oga")), "Ogg Vorbis");
        assert_eq!(format_label(Path::new("a.m4b")), "MPEG-4 (AAC)");
        assert_eq!(format_label(Path::new("a.ape")), "Monkey's Audio");
        assert_eq!(format_label(Path::new("a.xyz")), "XYZ");
        assert_eq!(format_label(Path::new("noext")), "");
    }

    #[test]
    fn read_track_falls_back_to_file_stem() {
        let t = TempDir::new("meta-fallback");
        let f = t.path().join("My Song.mp3");
        std::fs::write(&f, b"not audio").unwrap();
        let tr = read_track(&f);
        assert_eq!(tr.title, "My Song");
        assert_eq!(tr.file_name, "My Song.mp3");
        assert_eq!(tr.artist, None);
        assert_eq!(tr.duration_secs, 0.0);
    }

    #[test]
    fn scan_finds_audio_recursively_sorted_and_ignores_other_files() {
        let t = TempDir::new("meta-scan");
        let root = t.path();
        std::fs::create_dir_all(root.join("b/c")).unwrap();
        for f in ["b/c/2.flac", "a.mp3", "b/1.OGG", "cover.jpg", "notes.txt"] {
            std::fs::write(root.join(f), b"x").unwrap();
        }
        let mut files = Vec::new();
        collect_audio_files(root, &mut files).unwrap();
        files.sort();
        let got: Vec<_> = files.iter().map(|f| read_track(f).file_name).collect();
        assert_eq!(got, vec!["a.mp3", "1.OGG", "2.flac"]);
    }

    #[cfg(unix)]
    #[test]
    fn scan_survives_symlink_loops() {
        let t = TempDir::new("meta-loop");
        let root = t.path();
        std::fs::create_dir_all(root.join("album")).unwrap();
        std::fs::write(root.join("album/1.mp3"), b"x").unwrap();
        // album/loop -> .. (the root), and a second link to the same album.
        std::os::unix::fs::symlink(root, root.join("album/loop")).unwrap();
        std::os::unix::fs::symlink(root.join("album"), root.join("again")).unwrap();
        let mut files = Vec::new();
        collect_audio_files(root, &mut files).unwrap();
        assert_eq!(files.len(), 1, "{files:?}");
    }

    #[test]
    fn changing_one_tag_leaves_the_others() {
        let t = TempDir::new("meta-patch");
        let f = t.path().join("tone.wav");
        std::fs::write(&f, tiny_wav()).unwrap();
        let p = f.to_str().unwrap();
        write_metadata(
            p,
            EditableTags {
                title: "Title".into(),
                artist: "Artist".into(),
                genre: "Rock".into(),
                year: "1999".into(),
                track: "3/12".into(),
                ..Default::default()
            },
        )
        .unwrap();
        write_metadata(
            p,
            TagChanges {
                album: Some("Album".into()),
                genre: Some(String::new()),
                ..Default::default()
            },
        )
        .unwrap();
        let tags = read_metadata(p).unwrap().editable;
        assert_eq!(tags.title, "Title");
        assert_eq!(tags.artist, "Artist");
        assert_eq!(tags.album, "Album");
        assert_eq!(tags.genre, "");
        assert_eq!(tags.year, "1999");
        assert_eq!(tags.track, "3/12");
    }

    #[test]
    fn reads_embedded_lyrics() {
        let t = TempDir::new("meta-lyrics");
        let f = t.path().join("tone.wav");
        std::fs::write(&f, tiny_wav()).unwrap();
        assert_eq!(read_lyrics(&f).unwrap(), None);
        let mut tag = Tag::new(lofty::tag::TagType::Id3v2);
        tag.insert_text(ItemKey::Lyrics, "la\nla".into());
        tag.save_to_path(&f, WriteOptions::default()).unwrap();
        assert_eq!(read_lyrics(&f).unwrap().as_deref(), Some("la\nla"));
    }

    #[test]
    fn write_then_read_metadata_round_trips() {
        let t = TempDir::new("meta-rw");
        let f = t.path().join("tone.wav");
        std::fs::write(&f, tiny_wav()).unwrap();
        let p = f.to_str().unwrap();

        let edits = EditableTags {
            title: "  Title  ".into(),
            artist: "Artist".into(),
            album: "Album".into(),
            year: "2024".into(),
            track: "3/12".into(),
            ..Default::default()
        };
        write_metadata(p, edits).unwrap();

        let m = read_metadata(p).unwrap();
        assert_eq!(m.format, "WAV");
        assert_eq!(m.sample_rate, Some(8000));
        assert_eq!(m.channels, Some(1));
        assert_eq!(m.editable.title, "Title"); // trimmed
        assert_eq!(m.editable.artist, "Artist");
        assert_eq!(m.editable.album, "Album");
        assert_eq!(m.editable.year, "2024");
        assert_eq!(m.editable.track, "3/12");

        let tr = read_track(&f);
        assert_eq!(tr.title, "Title");
        assert_eq!(tr.track_number, Some(3));
        assert!((tr.duration_secs - 0.1).abs() < 0.01);

        // Clearing a field removes it.
        let edits = EditableTags {
            title: "Title".into(),
            ..Default::default()
        };
        write_metadata(p, edits).unwrap();
        let m = read_metadata(p).unwrap();
        assert_eq!(m.editable.artist, "");
        assert_eq!(m.editable.track, "");
    }

    /// Saving tags to the track that is playing: the decoder must deliver
    /// exactly the audio it would have without the save.
    #[test]
    fn saving_tags_does_not_disturb_a_running_decoder() {
        let t = TempDir::new("meta-playing");
        let f = t.path().join("tone.wav");
        let mut wav = tiny_wav();
        // Distinct, long audio, so the decoder cannot have read it all up front.
        let samples: Vec<u8> = (0..400_000u32)
            .flat_map(|i| ((i % 20_000) as i16).to_le_bytes())
            .collect();
        wav.truncate(44);
        wav[4..8].copy_from_slice(&(36 + samples.len() as u32).to_le_bytes());
        wav[40..44].copy_from_slice(&(samples.len() as u32).to_le_bytes());
        wav.extend_from_slice(&samples);
        std::fs::write(&f, wav).unwrap();
        let p = f.to_str().unwrap();

        let expected: Vec<i16> = crate::decoder::Decoder::new(p).unwrap().collect();
        assert_eq!(expected.len(), 400_000);

        let mut playing = crate::decoder::Decoder::new(p).unwrap();
        let mut got: Vec<i16> = playing.by_ref().take(1000).collect();
        let edits = EditableTags {
            title: "Changed while playing".into(),
            comment: "x".repeat(50_000),
            ..Default::default()
        };
        write_metadata(p, edits).unwrap();
        got.extend(playing);

        assert!(got == expected, "playback changed after the save");
        assert_eq!(read_track(&f).title, "Changed while playing");
    }

    #[test]
    fn reading_a_vanished_file_errors() {
        let t = TempDir::new("meta-gone");
        let p = t.path().join("gone.flac");
        assert!(read_metadata(p.to_str().unwrap()).is_err());
        assert!(read_artwork(p.to_str().unwrap()).is_err());
        assert!(read_replay_gain(p.to_str().unwrap()).is_err());
    }
}
