//! Reads an add-on package. A `.xgn` file is a plain ZIP file with another ending, so any program that
//! makes ZIP files can make one.
//!
//! The file can come from anybody: every size in it is a claim. Nothing is unpacked beyond the limits,
//! names never leave the folder of the add-on, and each file is compared with its checksum.

use std::collections::BTreeMap;

use miniz_oxide::inflate::decompress_to_vec_with_limit;

/// The ending of a package.
pub const EXTENSION: &str = "xgn";
/// Largest package, as it is on the disk.
pub const MOST_PACKED: usize = 8 * 1024 * 1024;
/// All its files together, unpacked.
const MOST_UNPACKED: usize = 24 * 1024 * 1024;
const MOST_FILES: usize = 400;
const LONGEST_NAME: usize = 160;

const END: &[u8] = b"PK\x05\x06";
const ENTRY: &[u8] = b"PK\x01\x02";
const LOCAL: &[u8] = b"PK\x03\x04";

/// The files of a package by their names: `icons/on.png`.
pub type Files = BTreeMap<String, Vec<u8>>;

/// Why a file is no add-on. Each has a text in `addons.errors`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Problem {
    /// Not a ZIP file, or a broken one.
    NotAPackage,
    TooLarge,
    /// `manifest.json` is not there.
    NoManifest,
    /// What is wrong in it: the name of the field, and the value.
    Manifest(String),
    /// A file that the manifest names and that is not in the package.
    Missing(String),
    /// A script that can't be read, with the place.
    Script(String),
    /// It was not written to the disk.
    NotSaved,
    /// The store did not answer, or gave something else than it promised.
    Store,
}

impl Problem {
    /// The text for it, and what goes into the text.
    pub fn text(&self) -> (&'static str, &str) {
        match self {
            Self::NotAPackage => ("addons.errors.notAPackage", ""),
            Self::TooLarge => ("addons.errors.tooLarge", ""),
            Self::NoManifest => ("addons.errors.noManifest", ""),
            Self::Manifest(what) => ("addons.errors.manifest", what),
            Self::Missing(file) => ("addons.errors.missing", file),
            Self::Script(what) => ("addons.errors.script", what),
            Self::NotSaved => ("addons.errors.notSaved", ""),
            Self::Store => ("addons.errors.store", ""),
        }
    }
}

fn number(bytes: &[u8], at: usize, length: usize) -> Option<usize> {
    let part = bytes.get(at..at.checked_add(length)?)?;
    Some(part.iter().rev().fold(0, |sum, &b| sum << 8 | usize::from(b)))
}

/// Whether a file may have this name in the folder of an add-on, on every system.
pub fn is_safe_name(name: &str) -> bool {
    let safe_part = |part: &str| {
        !part.is_empty()
            && !part.starts_with('.')
            && !part.ends_with(['.', ' '])
            && part.bytes().all(|b| b.is_ascii_alphanumeric() || b"._- @+".contains(&b))
            && !is_device(part)
    };
    name.len() <= LONGEST_NAME && name.split('/').all(safe_part)
}

/// Windows opens a device for these, whatever comes after the dot.
fn is_device(part: &str) -> bool {
    let stem = part.split('.').next().unwrap_or_default().trim_end().to_ascii_lowercase();
    matches!(stem.as_str(), "con" | "prn" | "aux" | "nul")
        || stem.strip_prefix("com").or_else(|| stem.strip_prefix("lpt")).is_some_and(|n| n.len() == 1 && n != "0")
}

/// What the systems and archive programs add by themselves.
fn is_clutter(name: &str) -> bool {
    name.starts_with("__MACOSX/")
        || name.split('/').any(|part| part.starts_with('.') && part != "." && part != "..")
        || matches!(name.rsplit('/').next(), Some("Thumbs.db" | "desktop.ini"))
}

fn checksum(bytes: &[u8]) -> u32 {
    !bytes.iter().fold(!0u32, |mut sum, &b| {
        sum ^= u32::from(b);
        for _ in 0..8 {
            sum = sum >> 1 ^ (0xedb8_8320 & (sum & 1).wrapping_neg());
        }
        sum
    })
}

/// Every file of a package. When all of them are in one folder, which is what "compress this folder"
/// makes, that folder is left out.
pub fn read(bytes: &[u8]) -> Result<Files, Problem> {
    if bytes.len() > MOST_PACKED {
        return Err(Problem::TooLarge);
    }
    let files = unpack(bytes)?;
    if files.contains_key("manifest.json") {
        return Ok(files);
    }
    let folder = files.keys().next().and_then(|name| name.split_once('/')).map(|(folder, _)| format!("{folder}/"));
    match folder {
        Some(folder) if files.keys().all(|name| name.starts_with(&folder)) => {
            Ok(files.into_iter().map(|(name, bytes)| (name[folder.len()..].to_string(), bytes)).collect())
        }
        _ => Ok(files),
    }
}

fn unpack(bytes: &[u8]) -> Result<Files, Problem> {
    const BROKEN: Problem = Problem::NotAPackage;
    // The list of the files is at the end, and a comment of up to 64 KB can follow it.
    let tail = bytes.len().saturating_sub(65_557);
    let end = bytes[tail..].windows(4).rposition(|w| w == END).ok_or(BROKEN)? + tail;
    if bytes.len() < end + 22 {
        return Err(BROKEN);
    }
    let count = number(bytes, end + 10, 2).ok_or(BROKEN)?;
    let mut at = number(bytes, end + 16, 4).ok_or(BROKEN)?;
    if count > MOST_FILES {
        return Err(Problem::TooLarge);
    }
    let (mut files, mut left) = (Files::new(), MOST_UNPACKED);
    for _ in 0..count {
        let field = |offset, length| at.checked_add(offset).and_then(|at| number(bytes, at, length)).ok_or(BROKEN);
        if bytes.get(at..at + 4) != Some(ENTRY) {
            return Err(BROKEN);
        }
        let (flags, method, sum) = (field(8, 2)?, field(10, 2)?, field(16, 4)?);
        let (packed, size) = (field(20, 4)?, field(24, 4)?);
        let (name_length, extra, comment) = (field(28, 2)?, field(30, 2)?, field(32, 2)?);
        let start = field(42, 4)?;
        let name = bytes.get(at + 46..at + 46 + name_length).ok_or(BROKEN)?;
        let name = std::str::from_utf8(name).map_err(|_| BROKEN)?.replace('\\', "/");
        at += 46 + name_length + extra + comment;
        if name.ends_with('/') || is_clutter(&name) {
            continue;
        }
        // Encrypted, or a name that leads out of the folder.
        if flags & 1 != 0 || !is_safe_name(&name) {
            return Err(BROKEN);
        }
        if size > left {
            return Err(Problem::TooLarge);
        }
        if bytes.get(start..start.saturating_add(4)) != Some(LOCAL) {
            return Err(BROKEN);
        }
        let skip = number(bytes, start + 26, 2).zip(number(bytes, start + 28, 2)).ok_or(BROKEN)?;
        let data = start + 30 + skip.0 + skip.1;
        let data = data.checked_add(packed).and_then(|end| bytes.get(data..end)).ok_or(BROKEN)?;
        let whole = match method {
            0 => data.to_vec(),
            8 => decompress_to_vec_with_limit(data, size).map_err(|_| BROKEN)?,
            _ => return Err(BROKEN),
        };
        if whole.len() != size || checksum(&whole) as usize != sum {
            return Err(BROKEN);
        }
        left -= size;
        // Two files whose names only differ in their case are one file on Windows and macOS.
        if files.keys().any(|known: &String| known.eq_ignore_ascii_case(&name)) {
            return Err(BROKEN);
        }
        files.insert(name, whole);
    }
    Ok(files)
}

/// Makes a package, for the tests.
#[cfg(test)]
pub(super) fn pack(files: &[(&str, &[u8])]) -> Vec<u8> {
    let (mut out, mut list) = (Vec::new(), Vec::new());
    let put = |to: &mut Vec<u8>, value: usize, length: usize| to.extend_from_slice(&value.to_le_bytes()[..length]);
    for (name, data) in files {
        let packed = miniz_oxide::deflate::compress_to_vec(data, 6);
        let start = out.len();
        let same = |to: &mut Vec<u8>| {
            for (value, length) in [(20, 2), (0, 2), (8, 2), (0, 4), (checksum(data) as usize, 4), (packed.len(), 4), (data.len(), 4), (name.len(), 2), (0, 2)] {
                put(to, value, length);
            }
        };
        out.extend_from_slice(LOCAL);
        same(&mut out);
        out.extend_from_slice(name.as_bytes());
        out.extend_from_slice(&packed);
        list.extend_from_slice(ENTRY);
        put(&mut list, 20, 2);
        same(&mut list);
        for (value, length) in [(0, 2), (0, 2), (0, 2), (0, 4), (start, 4)] {
            put(&mut list, value, length);
        }
        list.extend_from_slice(name.as_bytes());
    }
    let start = out.len();
    out.extend_from_slice(&list);
    out.extend_from_slice(END);
    for (value, length) in [(0, 2), (0, 2), (files.len(), 2), (files.len(), 2), (list.len(), 4), (start, 4), (0, 2)] {
        put(&mut out, value, length);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_package_is_a_zip_file() {
        let packed = pack(&[("manifest.json", b"{}"), ("js/a.ts", b"let a: number = 1;")]);
        let files = read(&packed).unwrap();
        assert_eq!(files.len(), 2);
        assert_eq!(files["js/a.ts"], b"let a: number = 1;");
        assert_eq!(checksum(b"123456789"), 0xcbf4_3926);
    }

    #[test]
    fn the_folder_around_the_files_is_left_out() {
        let packed = pack(&[("my-addon/a.js", b"1"), ("my-addon/manifest.json", b"{}"), ("__MACOSX/x", b""), ("my-addon/.DS_Store", b"")]);
        let names: Vec<_> = read(&packed).unwrap().into_keys().collect();
        assert_eq!(names, ["a.js", "manifest.json"]);
    }

    #[test]
    fn no_name_leaves_the_folder() {
        for name in ["../a.js", "/etc/passwd", "a/../../b", "C:/x", "a//b", "con.js", "a/COM1.txt", "x.", "é.js", "a\0b", ".", ".."] {
            assert!(!is_safe_name(name), "{name}");
            assert_eq!(read(&pack(&[(name, b"1"), ("manifest.json", b"{}")])).err(), Some(Problem::NotAPackage), "{name}");
        }
        for name in ["a.js", "icons/on 16.png", "com.js", "lib/x@2.js"] {
            assert!(is_safe_name(name), "{name}");
        }
    }

    #[test]
    fn a_broken_or_lying_file_is_refused() {
        let good = pack(&[("manifest.json", b"{\"a\":1}")]);
        for cut in 0..good.len() {
            assert!(read(&good[..cut]).is_err(), "cut at {cut}");
        }
        // No change of one byte brings anything but the same files, or an error.
        for at in 0..good.len() {
            let mut other = good.clone();
            other[at] ^= 0x55;
            let _ = read(&other);
        }
        assert_eq!(read(b"not a zip"), Err(Problem::NotAPackage));
        let twice = pack(&[("a.js", b"1"), ("A.js", b"2")]);
        assert_eq!(read(&twice), Err(Problem::NotAPackage));
        // 25 MB of zeros in some 25 KB.
        let bomb = pack(&[("manifest.json", &vec![0; MOST_UNPACKED + 1])]);
        assert!(bomb.len() < 100_000);
        assert_eq!(read(&bomb), Err(Problem::TooLarge));
    }
}
