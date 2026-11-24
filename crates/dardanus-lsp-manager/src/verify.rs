//! Checks of a downloaded file before anything is extracted (ADR 0014):
//!
//! 1. the catalog's SHA-256 (or the npm `integrity`, sha512) must match;
//! 2. each of the publisher's own checks the catalog lists for the asset must pass: GitHub's
//!    asset `digest` in the release record, a checksum file (ruff's `.sha256`, tinymist's,
//!    Node.js's `SHASUMS256.txt`, Eclipse's `.sha256`), a minisign signature with the key
//!    pinned in the catalog (zls), the npm registry's `dist.integrity` for the version.
//!
//! Every response here is untrusted input: parsed tolerantly, with sizes capped by the fetcher.

use std::io::{self, Read, Write};
use std::path::Path;

use base64::Engine;
use sha2::{Digest, Sha256, Sha512};

/// Lower-case hex.
pub fn hex(bytes: &[u8]) -> String {
    const DIGITS: &[u8; 16] = b"0123456789abcdef";
    let mut s = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        s.push(DIGITS[(b >> 4) as usize] as char);
        s.push(DIGITS[(b & 15) as usize] as char);
    }
    s
}

/// The digests of one file, computed while it is written.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Digests {
    pub sha256: String,
    /// `sha512-<base64>`, npm's `integrity` form.
    pub integrity: String,
}

/// A writer that hashes what passes through.
pub struct HashingWriter<W> {
    inner: W,
    sha256: Sha256,
    sha512: Sha512,
}

impl<W: Write> HashingWriter<W> {
    pub fn new(inner: W) -> HashingWriter<W> {
        HashingWriter { inner, sha256: Sha256::new(), sha512: Sha512::new() }
    }

    pub fn finish(self) -> (W, Digests) {
        let sha256 = hex(&self.sha256.finalize());
        let integrity = format!("sha512-{}", base64::engine::general_purpose::STANDARD.encode(self.sha512.finalize()));
        (self.inner, Digests { sha256, integrity })
    }
}

impl<W: Write> Write for HashingWriter<W> {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        let n = self.inner.write(buf)?;
        self.sha256.update(&buf[..n]);
        self.sha512.update(&buf[..n]);
        Ok(n)
    }

    fn flush(&mut self) -> io::Result<()> {
        self.inner.flush()
    }
}

/// The SHA-256 of a file on disk.
pub fn sha256_file(path: &Path) -> io::Result<String> {
    let mut f = std::fs::File::open(path)?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 256 << 10];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(hex(&h.finalize()))
}

#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum VerifyError {
    #[error("the file does not match the catalog's hash")]
    HashMismatch,
    #[error("the publisher's record does not list this file with the same hash")]
    PublisherMismatch,
    #[error("the publisher's record could not be read: {0}")]
    PublisherUnreadable(String),
    #[error("the signature is not valid for this file and the pinned key")]
    BadSignature,
}

impl VerifyError {
    pub fn code(&self) -> &'static str {
        match self {
            VerifyError::HashMismatch => "hashMismatch",
            VerifyError::PublisherMismatch => "publisherMismatch",
            VerifyError::PublisherUnreadable(_) => "publisherUnreadable",
            VerifyError::BadSignature => "badSignature",
        }
    }
}

/// The catalog's hash (SHA-256 or npm integrity) against what was downloaded.
pub fn catalog_hash(digests: &Digests, sha256: Option<&str>, integrity: Option<&str>) -> Result<(), VerifyError> {
    let mut checked = false;
    if let Some(h) = sha256 {
        checked = true;
        if !digests.sha256.eq_ignore_ascii_case(h) {
            return Err(VerifyError::HashMismatch);
        }
    }
    if let Some(i) = integrity {
        checked = true;
        if !integrity_matches(&digests.integrity, i) {
            return Err(VerifyError::HashMismatch);
        }
    }
    if checked { Ok(()) } else { Err(VerifyError::HashMismatch) }
}

/// npm integrity strings may list several hashes (`sha512-a sha1-b`); the sha512 one counts.
fn integrity_matches(ours: &str, theirs: &str) -> bool {
    theirs.split_whitespace().filter(|t| t.starts_with("sha512-")).any(|t| {
        let t = t.split('?').next().unwrap_or(t);
        t == ours
    })
}

/// The SHA-256 a checksum file gives for `name`: lines `<hex>  <name>` or `<hex> *<name>`
/// (also `<name>: <hex>`), or a file holding one bare hash.
pub fn hash_from_sums(text: &str, name: &str) -> Option<String> {
    let is_hex = |s: &str| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit());
    let lines: Vec<&str> = text.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
    for line in &lines {
        let mut parts = line.split_whitespace();
        let (Some(a), b) = (parts.next(), parts.next()) else { continue };
        if is_hex(a)
            && let Some(file) = b
        {
            let file = file.trim_start_matches('*');
            let file = file.rsplit(['/', '\\']).next().unwrap_or(file);
            if file == name {
                return Some(a.to_ascii_lowercase());
            }
        }
    }
    match lines.as_slice() {
        [one] => {
            let first = one.split_whitespace().next().unwrap_or("");
            (is_hex(first) && one.split_whitespace().count() == 1).then(|| first.to_ascii_lowercase())
        }
        _ => None,
    }
}

/// A checksum file must give `name` the downloaded SHA-256.
pub fn sums_file(text: &[u8], name: &str, digests: &Digests) -> Result<(), VerifyError> {
    let text = std::str::from_utf8(text).map_err(|_| VerifyError::PublisherUnreadable("not text".into()))?;
    match hash_from_sums(text, name) {
        Some(h) if h == digests.sha256 => Ok(()),
        Some(_) => Err(VerifyError::PublisherMismatch),
        None => Err(VerifyError::PublisherUnreadable(format!("{name} is not listed"))),
    }
}

/// GitHub's release record (`releases/tags/<tag>` or `releases/latest`) must list `name` with
/// `digest` `sha256:<the downloaded hash>`.
pub fn github_digest(record: &[u8], name: &str, digests: &Digests) -> Result<(), VerifyError> {
    let v: serde_json::Value =
        serde_json::from_slice(record).map_err(|e| VerifyError::PublisherUnreadable(e.to_string()))?;
    let assets = v
        .get("assets")
        .and_then(|a| a.as_array())
        .ok_or_else(|| VerifyError::PublisherUnreadable("no assets".into()))?;
    let asset = assets
        .iter()
        .find(|a| a.get("name").and_then(|n| n.as_str()) == Some(name))
        .ok_or_else(|| VerifyError::PublisherUnreadable(format!("{name} is not listed")))?;
    match asset.get("digest").and_then(|d| d.as_str()) {
        Some(d) if d.eq_ignore_ascii_case(&format!("sha256:{}", digests.sha256)) => Ok(()),
        Some(_) => Err(VerifyError::PublisherMismatch),
        None => Err(VerifyError::PublisherUnreadable("the record has no digest".into())),
    }
}

/// The npm registry's version record must carry the downloaded `integrity`.
pub fn npm_registry(record: &[u8], digests: &Digests) -> Result<(), VerifyError> {
    let v: serde_json::Value =
        serde_json::from_slice(record).map_err(|e| VerifyError::PublisherUnreadable(e.to_string()))?;
    match v.pointer("/dist/integrity").and_then(|i| i.as_str()) {
        Some(i) if integrity_matches(&digests.integrity, i) => Ok(()),
        Some(_) => Err(VerifyError::PublisherMismatch),
        None => Err(VerifyError::PublisherUnreadable("the record has no integrity".into())),
    }
}

/// A minisign signature (prehashed, the current format) by the pinned key over the file.
pub fn minisign(signature: &[u8], public_key: &str, file: &Path) -> Result<(), VerifyError> {
    let key = minisign_verify::PublicKey::from_base64(public_key).map_err(|_| VerifyError::BadSignature)?;
    let text = std::str::from_utf8(signature).map_err(|_| VerifyError::BadSignature)?;
    let sig = minisign_verify::Signature::decode(text).map_err(|_| VerifyError::BadSignature)?;
    let mut stream = key.verify_stream(&sig).map_err(|_| VerifyError::BadSignature)?;
    let mut f = std::fs::File::open(file).map_err(|e| VerifyError::PublisherUnreadable(e.to_string()))?;
    let mut buf = vec![0u8; 256 << 10];
    loop {
        let n = f.read(&mut buf).map_err(|e| VerifyError::PublisherUnreadable(e.to_string()))?;
        if n == 0 {
            break;
        }
        stream.update(&buf[..n]);
    }
    stream.finalize().map_err(|_| VerifyError::BadSignature)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    fn digests(bytes: &[u8]) -> Digests {
        let mut w = HashingWriter::new(Vec::new());
        w.write_all(bytes).unwrap();
        w.finish().1
    }

    #[test]
    fn digests_match_known_values() {
        let d = digests(b"abc");
        assert_eq!(d.sha256, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        assert!(d.integrity.starts_with(
            "sha512-3a81oZNherrMQXNJriBBMRLm+k6JqX6iCp7u5ktV05ohkpkqJ0/BqDa6PCOj/uu9RU1EI2Q86A4qmslPpUyknw=="
        ));
        assert!(catalog_hash(&d, Some(&d.sha256), None).is_ok());
        assert!(catalog_hash(&d, None, Some(&d.integrity)).is_ok());
        assert_eq!(catalog_hash(&d, Some(&"0".repeat(64)), None), Err(VerifyError::HashMismatch));
        assert_eq!(catalog_hash(&d, None, Some("sha512-AAAA")), Err(VerifyError::HashMismatch));
        assert_eq!(catalog_hash(&d, None, None), Err(VerifyError::HashMismatch));
    }

    #[test]
    fn checksum_files_in_their_usual_forms() {
        let h = "00c5d5793d308e8575b16b7303527110dd49bd02d46db0a8668b0eefdca14c2e";
        assert_eq!(
            hash_from_sums(&format!("{h} *ruff-x86_64-pc-windows-msvc.zip\n"), "ruff-x86_64-pc-windows-msvc.zip")
                .as_deref(),
            Some(h)
        );
        let node = format!("{}  node-v26.13.1-win-arm64.zip\n{h}  node-v26.13.1-win-x64.zip\n", "1".repeat(64));
        assert_eq!(hash_from_sums(&node, "node-v26.13.1-win-x64.zip").as_deref(), Some(h));
        assert_eq!(hash_from_sums(&node, "missing.zip"), None);
        // Eclipse's .sha256 holds the bare hash.
        assert_eq!(hash_from_sums(&format!("{h}\n"), "jdt.tar.gz").as_deref(), Some(h));
        assert_eq!(hash_from_sums("not a hash\n", "x"), None);
    }

    #[test]
    fn publisher_records_must_agree() {
        let d = digests(b"payload");
        let record = serde_json::json!({ "assets": [
            { "name": "a.zip", "digest": format!("sha256:{}", d.sha256) },
            { "name": "b.zip", "digest": format!("sha256:{}", "0".repeat(64)) },
            { "name": "c.zip", "digest": null },
        ]});
        let bytes = serde_json::to_vec(&record).unwrap();
        assert!(github_digest(&bytes, "a.zip", &d).is_ok());
        assert_eq!(github_digest(&bytes, "b.zip", &d), Err(VerifyError::PublisherMismatch));
        assert!(matches!(github_digest(&bytes, "c.zip", &d), Err(VerifyError::PublisherUnreadable(_))));
        assert!(matches!(github_digest(&bytes, "zzz.zip", &d), Err(VerifyError::PublisherUnreadable(_))));
        assert!(matches!(github_digest(b"<html>", "a.zip", &d), Err(VerifyError::PublisherUnreadable(_))));

        let npm = serde_json::to_vec(&serde_json::json!({ "dist": { "integrity": d.integrity } })).unwrap();
        assert!(npm_registry(&npm, &d).is_ok());
        let other = serde_json::to_vec(&serde_json::json!({ "dist": { "integrity": "sha512-xyz" } })).unwrap();
        assert_eq!(npm_registry(&other, &d), Err(VerifyError::PublisherMismatch));
    }
}
