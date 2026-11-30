//! A zip entry's encryption undone with the password the user typed: ZipCrypto (PKWARE's old
//! stream cipher) and WinZip AES (AE-1 and AE-2, 128, 192 or 256 bits). Both decrypt the entry's
//! packed bytes as they are read; the caller unpacks what comes out.
//!
//! - **ZipCrypto**: three keys from the password; the twelve bytes before the data decrypt to a
//!   check byte (the CRC's high byte, or the time's with a data descriptor), so a wrong password is
//!   told at once 255 times in 256; the rest show as a CRC that fails at the entry's end
//!   ([`Checked`]). The password is taken as UTF-8, and where that fails as the DOS code page 866
//!   (what Windows tools of Cyrillic systems wrote).
//! - **WinZip AES**: PBKDF2-HMAC-SHA1 (1000 rounds) over the salt gives the AES key, the HMAC key
//!   and a two-byte check; the data is AES-CTR with a little-endian counter, and its HMAC-SHA1
//!   (ten bytes after it) is checked at its end. AE-1 keeps the CRC too; AE-2 does not.
//!
//! Keys live in memory only while the entry is read and are wiped when they go; the password is
//! never kept here.

use std::io::{self, Read};

use aes::cipher::{BlockCipherEncrypt, KeyInit};
use hmac::{Mac, SimpleHmac};
use sha1::Sha1;
use zeroize::{Zeroize, Zeroizing};

use crate::archive::Secret;

/// The marker of bytes that do not decrypt or check out: a wrong password (or a damaged entry).
#[derive(Debug)]
pub struct BadKey;

impl std::fmt::Display for BadKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("the password does not open this entry")
    }
}

impl std::error::Error for BadKey {}

fn bad_key() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, BadKey)
}

/// The error is [`BadKey`]'s.
pub fn is_bad_key(e: &io::Error) -> bool {
    e.get_ref().is_some_and(|inner| inner.is::<BadKey>())
}

/// The password's bytes as a zip's ZipCrypto may have taken them: UTF-8, then code page 866 where
/// that differs.
fn candidates(password: &Secret) -> Vec<Zeroizing<Vec<u8>>> {
    let text = password.text();
    let mut out = vec![Zeroizing::new(text.as_bytes().to_vec())];
    if !text.is_ascii() {
        let (dos, _, lossy) = encoding_rs::IBM866.encode(text);
        if !lossy && dos.as_ref() != text.as_bytes() {
            out.push(Zeroizing::new(dos.into_owned()));
        }
    }
    out
}

const fn crc_table() -> [u32; 256] {
    let mut table = [0u32; 256];
    let mut i = 0;
    while i < 256 {
        let mut c = i as u32;
        let mut k = 0;
        while k < 8 {
            c = if c & 1 != 0 { 0xEDB8_8320 ^ (c >> 1) } else { c >> 1 };
            k += 1;
        }
        table[i] = c;
        i += 1;
    }
    table
}

static CRC: [u32; 256] = crc_table();

fn crc_byte(crc: u32, b: u8) -> u32 {
    CRC[((crc ^ u32::from(b)) & 0xFF) as usize] ^ (crc >> 8)
}

/// ZipCrypto's three keys.
struct Keys([u32; 3]);

impl Drop for Keys {
    fn drop(&mut self) {
        self.0.zeroize();
    }
}

impl Keys {
    fn new(password: &[u8]) -> Keys {
        let mut k = Keys([0x1234_5678, 0x2345_6789, 0x3456_7890]);
        for b in password {
            k.update(*b);
        }
        k
    }

    fn update(&mut self, b: u8) {
        let [k0, k1, k2] = &mut self.0;
        *k0 = crc_byte(*k0, b);
        *k1 = k1.wrapping_add(*k0 & 0xFF).wrapping_mul(134_775_813).wrapping_add(1);
        *k2 = crc_byte(*k2, (*k1 >> 24) as u8);
    }

    fn decrypt(&mut self, c: u8) -> u8 {
        let t = (self.0[2] | 2) as u16;
        let p = c ^ (t.wrapping_mul(t ^ 1) >> 8) as u8;
        self.update(p);
        p
    }
}

/// A ZipCrypto entry's bytes, decrypted.
pub struct ZipCrypto<R: Read> {
    inner: R,
    keys: Keys,
}

/// Opens a ZipCrypto entry: its twelve-byte header is read from `inner` and must decrypt to one of
/// `checks`. `None` for a wrong password.
pub fn zip_crypto<R: Read>(mut inner: R, password: &Secret, checks: &[u8]) -> io::Result<Option<ZipCrypto<R>>> {
    let mut head = [0u8; 12];
    inner.read_exact(&mut head)?;
    for bytes in candidates(password) {
        let mut keys = Keys::new(&bytes);
        let mut last = 0u8;
        for c in head {
            last = keys.decrypt(c);
        }
        if checks.contains(&last) {
            head.zeroize();
            return Ok(Some(ZipCrypto { inner, keys }));
        }
    }
    Ok(None)
}

impl<R: Read> Read for ZipCrypto<R> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let n = self.inner.read(buf)?;
        for b in &mut buf[..n] {
            *b = self.keys.decrypt(*b);
        }
        Ok(n)
    }
}

/// The AES key, by its size.
enum Cipher {
    A128(aes::Aes128),
    A192(aes::Aes192),
    A256(aes::Aes256),
}

impl Cipher {
    fn encrypt(&self, blocks: &mut [aes::Block]) {
        match self {
            Cipher::A128(c) => c.encrypt_blocks(blocks),
            Cipher::A192(c) => c.encrypt_blocks(blocks),
            Cipher::A256(c) => c.encrypt_blocks(blocks),
        }
    }
}

/// The bytes of a WinZip AES entry after its check: decrypted as read, its HMAC checked at the end.
pub struct WinZipAes<R: Read> {
    inner: R,
    /// Bytes of data left before the authentication code.
    left: u64,
    cipher: Cipher,
    mac: SimpleHmac<Sha1>,
    counter: u128,
    stream: [u8; 16],
    /// Keystream bytes of `stream` used.
    used: usize,
    checked: bool,
}

/// Key, check and salt sizes of a WinZip AES strength (1, 2, 3).
fn sizes(strength: u8) -> Option<(usize, usize)> {
    match strength {
        1 => Some((16, 8)),
        2 => Some((24, 12)),
        3 => Some((32, 16)),
        _ => None,
    }
}

/// The authentication code's length.
const MAC_LEN: u64 = 10;

/// Opens a WinZip AES entry of `strength` whose packed bytes (salt, check, data, code) are `packed`
/// long. `None` for a wrong password; `InvalidData` for a strength or size that makes no sense.
pub fn winzip_aes<R: Read>(
    mut inner: R,
    password: &Secret,
    strength: u8,
    packed: u64,
) -> io::Result<Option<WinZipAes<R>>> {
    let (key_len, salt_len) = sizes(strength).ok_or_else(|| io::Error::from(io::ErrorKind::InvalidData))?;
    let left =
        packed.checked_sub(salt_len as u64 + 2 + MAC_LEN).ok_or_else(|| io::Error::from(io::ErrorKind::InvalidData))?;
    let mut salt = [0u8; 16];
    inner.read_exact(&mut salt[..salt_len])?;
    let mut check = [0u8; 2];
    inner.read_exact(&mut check)?;
    let mut derived = Zeroizing::new(vec![0u8; 2 * key_len + 2]);
    pbkdf2::pbkdf2::<SimpleHmac<Sha1>>(password.text().as_bytes(), &salt[..salt_len], 1000, &mut derived)
        .map_err(|_| io::Error::from(io::ErrorKind::InvalidData))?;
    if derived[2 * key_len..] != check {
        return Ok(None);
    }
    let key = &derived[..key_len];
    let invalid = |_| io::Error::from(io::ErrorKind::InvalidData);
    let cipher = match strength {
        1 => Cipher::A128(aes::Aes128::new_from_slice(key).map_err(invalid)?),
        2 => Cipher::A192(aes::Aes192::new_from_slice(key).map_err(invalid)?),
        _ => Cipher::A256(aes::Aes256::new_from_slice(key).map_err(invalid)?),
    };
    let mac = <SimpleHmac<Sha1> as KeyInit>::new_from_slice(&derived[key_len..2 * key_len]).map_err(invalid)?;
    Ok(Some(WinZipAes { inner, left, cipher, mac, counter: 1, stream: [0; 16], used: 16, checked: false }))
}

impl<R: Read> WinZipAes<R> {
    /// XORs `buf` with the keystream, in batches of counter blocks.
    fn crypt(&mut self, mut buf: &mut [u8]) {
        while !buf.is_empty() {
            if self.used == 16 && buf.len() >= 16 {
                let n = (buf.len() / 16).min(32);
                let mut blocks = [aes::Block::default(); 32];
                for b in &mut blocks[..n] {
                    b.copy_from_slice(&self.counter.to_le_bytes());
                    self.counter = self.counter.wrapping_add(1);
                }
                self.cipher.encrypt(&mut blocks[..n]);
                let (whole, rest) = std::mem::take(&mut buf).split_at_mut(n * 16);
                for (chunk, block) in whole.chunks_mut(16).zip(&blocks) {
                    for (x, k) in chunk.iter_mut().zip(block.iter()) {
                        *x ^= k;
                    }
                }
                for b in &mut blocks[..n] {
                    b.as_mut_slice().zeroize();
                }
                buf = rest;
                continue;
            }
            if self.used == 16 {
                let mut block = aes::Block::from(self.counter.to_le_bytes());
                self.cipher.encrypt(std::slice::from_mut(&mut block));
                self.stream.copy_from_slice(&block);
                block.as_mut_slice().zeroize();
                self.counter = self.counter.wrapping_add(1);
                self.used = 0;
            }
            let n = buf.len().min(16 - self.used);
            for (x, k) in buf[..n].iter_mut().zip(&self.stream[self.used..self.used + n]) {
                *x ^= k;
            }
            self.used += n;
            buf = &mut buf[n..];
        }
    }

    /// The code after the data against the HMAC of what was read.
    fn check(&mut self) -> io::Result<()> {
        self.checked = true;
        let mut code = [0u8; MAC_LEN as usize];
        self.inner.read_exact(&mut code).map_err(|_| bad_key())?;
        let mac = std::mem::replace(&mut self.mac, <SimpleHmac<Sha1> as KeyInit>::new(&Default::default()));
        let want = mac.finalize().into_bytes();
        let same = want.iter().zip(code).fold(0u8, |acc, (a, b)| acc | (a ^ b)) == 0;
        if same { Ok(()) } else { Err(bad_key()) }
    }
}

impl<R: Read> Drop for WinZipAes<R> {
    fn drop(&mut self) {
        self.stream.zeroize();
    }
}

impl<R: Read> Read for WinZipAes<R> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if self.left == 0 {
            if !self.checked {
                self.check()?;
            }
            return Ok(0);
        }
        let want = buf.len().min(usize::try_from(self.left).unwrap_or(usize::MAX));
        let n = self.inner.read(&mut buf[..want])?;
        if n == 0 {
            return Err(io::Error::from(io::ErrorKind::UnexpectedEof));
        }
        self.left -= n as u64;
        self.mac.update(&buf[..n]);
        self.crypt(&mut buf[..n]);
        // Checked with the last of the data: an unpacker stops at its own end and may never ask
        // for more.
        if self.left == 0 {
            self.check()?;
        }
        Ok(n)
    }
}

/// An encrypted entry's unpacked bytes, checked against their CRC (where the entry keeps one) at
/// their end; bytes that fail to unpack or to check were read with a wrong password ([`BadKey`]).
pub struct Checked<R: Read> {
    inner: R,
    want: Option<u32>,
    crc: flate2::Crc,
}

impl<R: Read> Checked<R> {
    pub fn new(inner: R, want: Option<u32>) -> Checked<R> {
        Checked { inner, want, crc: flate2::Crc::new() }
    }
}

impl<R: Read> Read for Checked<R> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let n = self.inner.read(buf).map_err(|e| match e.kind() {
            io::ErrorKind::InvalidData | io::ErrorKind::InvalidInput | io::ErrorKind::UnexpectedEof => bad_key(),
            _ => e,
        })?;
        if n == 0 && !buf.is_empty() {
            return match self.want {
                Some(want) if self.crc.sum() != want => Err(bad_key()),
                _ => Ok(0),
            };
        }
        self.crc.update(&buf[..n]);
        Ok(n)
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn the_crc_table_is_zips() {
        let mut c = flate2::Crc::new();
        c.update(b"123456789");
        let mine = b"123456789".iter().fold(0xFFFF_FFFFu32, |crc, b| crc_byte(crc, *b)) ^ 0xFFFF_FFFF;
        assert_eq!(mine, c.sum());
    }

    #[test]
    fn a_password_in_another_code_page_is_tried_too() {
        let s = Secret::new("пароль".into());
        let c = candidates(&s);
        assert_eq!(c.len(), 2);
        assert_eq!(c[1].as_slice(), [0xAF, 0xA0, 0xE0, 0xAE, 0xAB, 0xEC]);
        assert_eq!(candidates(&Secret::new("plain".into())).len(), 1);
    }
}
