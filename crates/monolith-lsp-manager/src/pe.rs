//! The version a Windows program carries in its resources (`VS_FIXEDFILEINFO`), read from the file:
//! nothing is started to learn it. Whether a Node.js is new enough is decided by it on Windows. A
//! macOS (Mach-O) or Linux (ELF) program carries no such version: there detection reads the
//! header Node.js installs beside its program instead (`detect`).

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

/// Resource sections larger than this are not read (Node.js's has a few KiB).
const MAX_SECTION: u64 = 8 << 20;
/// `VS_FIXEDFILEINFO.dwSignature`, as it lies in the file.
const SIGNATURE: [u8; 4] = 0xFEEF_04BDu32.to_le_bytes();

fn u16_at(b: &[u8], at: usize) -> Option<u16> {
    Some(u16::from_le_bytes(b.get(at..at.checked_add(2)?)?.try_into().ok()?))
}

fn u32_at(b: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes(b.get(at..at.checked_add(4)?)?.try_into().ok()?))
}

fn read_at(file: &mut File, at: u64, len: usize) -> Option<Vec<u8>> {
    file.seek(SeekFrom::Start(at)).ok()?;
    let mut out = vec![0; len];
    file.read_exact(&mut out).ok()?;
    Some(out)
}

/// `major.minor.patch` of a program's file version; `None` for a file that has none or is no
/// program.
pub fn file_version(path: &Path) -> Option<String> {
    let mut file = File::open(path).ok()?;
    let dos = read_at(&mut file, 0, 64)?;
    if &dos[..2] != b"MZ" {
        return None;
    }
    let header = u64::from(u32_at(&dos, 60)?);
    // The signature and the COFF header.
    let coff = read_at(&mut file, header, 24)?;
    if &coff[..4] != b"PE\0\0" {
        return None;
    }
    let sections = usize::from(u16_at(&coff, 6)?);
    let optional = u64::from(u16_at(&coff, 20)?);
    let table = read_at(&mut file, header + 24 + optional, sections * 40)?;
    let resources = table.as_chunks::<40>().0.iter().find(|s| &s[..6] == b".rsrc\0")?;
    let (size, start) = (u64::from(u32_at(resources, 16)?), u64::from(u32_at(resources, 20)?));
    if size > MAX_SECTION {
        return None;
    }
    let section = read_at(&mut file, start, usize::try_from(size).ok()?)?;
    let info = section.windows(4).position(|w| w == SIGNATURE)?;
    // dwSignature, dwStrucVersion, dwFileVersionMS, dwFileVersionLS.
    let (high, low) = (u32_at(&section, info + 8)?, u32_at(&section, info + 12)?);
    Some(format!("{}.{}.{}", high >> 16, high & 0xFFFF, low >> 16))
}

#[cfg(test)]
pub(crate) mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    /// A file laid out as a program whose resources carry a version.
    pub(crate) fn program(version: [u16; 3]) -> Vec<u8> {
        let mut b = vec![0u8; 64];
        b[..2].copy_from_slice(b"MZ");
        b[60..64].copy_from_slice(&64u32.to_le_bytes());
        b.extend_from_slice(b"PE\0\0");
        let mut coff = [0u8; 20];
        coff[2..4].copy_from_slice(&1u16.to_le_bytes());
        b.extend_from_slice(&coff);
        let mut section = [0u8; 40];
        section[..5].copy_from_slice(b".rsrc");
        let start = u32::try_from(b.len() + 40).unwrap();
        section[16..20].copy_from_slice(&64u32.to_le_bytes());
        section[20..24].copy_from_slice(&start.to_le_bytes());
        b.extend_from_slice(&section);
        let mut resources = [0u8; 64];
        resources[8..12].copy_from_slice(&SIGNATURE);
        let high = (u32::from(version[0]) << 16) | u32::from(version[1]);
        resources[16..20].copy_from_slice(&high.to_le_bytes());
        resources[20..24].copy_from_slice(&(u32::from(version[2]) << 16).to_le_bytes());
        b.extend_from_slice(&resources);
        b
    }

    #[test]
    fn the_version_of_a_program_is_read_from_its_file() {
        let dir = tempfile::tempdir().unwrap();
        let at = |name: &str, bytes: &[u8]| {
            let p = dir.path().join(name);
            std::fs::write(&p, bytes).unwrap();
            p
        };
        assert_eq!(file_version(&at("node.exe", &program([24, 16, 0]))).as_deref(), Some("24.16.0"));
        assert_eq!(file_version(&at("text.exe", b"MZ")), None);
        assert_eq!(file_version(&at("shim.exe", b"#!/bin/sh\n")), None);
        assert_eq!(file_version(&dir.path().join("none.exe")), None);
        // Cut short, or with sizes that lead outside the file.
        let whole = program([24, 16, 0]);
        for len in [70, 100, whole.len() - 1] {
            assert_eq!(file_version(&at("cut.exe", &whole[..len])), None, "{len}");
        }
        let mut wild = whole.clone();
        wild[60..64].copy_from_slice(&u32::MAX.to_le_bytes());
        assert_eq!(file_version(&at("wild.exe", &wild)), None);
        let mut many = whole;
        many[70..72].copy_from_slice(&u16::MAX.to_le_bytes());
        assert_eq!(file_version(&at("many.exe", &many)), None);
    }

    #[cfg(windows)]
    #[test]
    fn a_real_program_has_one() {
        let windows = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
        let version = file_version(&Path::new(&windows).join("System32").join("cmd.exe")).expect("a version");
        assert!(version.starts_with("10."), "{version}");
    }
}
