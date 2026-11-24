//! The compound file container (old Office files): one stream by name. Chains are bounded by
//! the file's own size, so a looping or repeated chain ends.

use monolith_core::workspace::FsErrorCode;

use crate::{Result, u16_le, u32_le};

pub const MAGIC: [u8; 8] = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];
const FREE: u32 = 0xFFFF_FFFA;
const MINI: usize = 64;
const MINI_CUTOFF: u32 = 4096;

pub struct Cfb<'a> {
    b: &'a [u8],
    sector: usize,
    fat: Vec<u32>,
    dir: Vec<u8>,
}

struct Entry {
    name: String,
    start: u32,
    size: u32,
}

impl<'a> Cfb<'a> {
    pub fn open(b: &'a [u8]) -> Result<Cfb<'a>> {
        if b.len() < 512 || !b.starts_with(&MAGIC) {
            return Err(FsErrorCode::Damaged);
        }
        let sector = match u16_le(b, 30) {
            Some(9) => 512,
            Some(12) => 4096,
            _ => return Err(FsErrorCode::Damaged),
        };
        let max = b.len() / sector + 1;
        // The list of the FAT's own sectors: 109 in the header, then a chain.
        let mut ids: Vec<u32> = (0..109).filter_map(|i| u32_le(b, 76 + i * 4)).filter(|id| *id < FREE).collect();
        let mut next = u32_le(b, 68).unwrap_or(FREE);
        let mut hops = 0;
        while next < FREE && hops < max && ids.len() < max {
            let Some(s) = sector_at(b, sector, next) else { break };
            let n = sector / 4 - 1;
            ids.extend((0..n).filter_map(|i| u32_le(s, i * 4)).filter(|id| *id < FREE));
            next = u32_le(s, n * 4).unwrap_or(FREE);
            hops += 1;
        }
        ids.truncate(max);
        let mut fat = Vec::new();
        for id in ids {
            let Some(s) = sector_at(b, sector, id) else { break };
            fat.extend(s.chunks_exact(4).map(|c| u32::from_le_bytes([c[0], c[1], c[2], c[3]])));
            // No more entries than the file has sectors.
            if fat.len() >= max {
                fat.truncate(max);
                break;
            }
        }
        let mut cfb = Cfb { b, sector, fat, dir: Vec::new() };
        cfb.dir = cfb.chain(u32_le(b, 48).unwrap_or(FREE), b.len())?;
        Ok(cfb)
    }

    /// The bytes of a chain, at most `limit` (and never more than the file has).
    fn chain(&self, start: u32, limit: usize) -> Result<Vec<u8>> {
        let mut out = Vec::new();
        let mut id = start;
        let mut hops = 0;
        while id < FREE && out.len() < limit {
            hops += 1;
            if hops > self.fat.len() + 1 {
                return Err(FsErrorCode::Damaged);
            }
            out.extend_from_slice(sector_at(self.b, self.sector, id).ok_or(FsErrorCode::Damaged)?);
            id = *self.fat.get(id as usize).ok_or(FsErrorCode::Damaged)?;
        }
        out.truncate(limit);
        Ok(out)
    }

    fn entries(&self) -> impl Iterator<Item = Entry> + '_ {
        self.dir.chunks_exact(128).map(|e| {
            let n = usize::from(u16_le(e, 64).unwrap_or(0)).min(64);
            let units: Vec<u16> = e[..n].chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
            Entry {
                name: String::from_utf16_lossy(&units).trim_end_matches('\0').to_string(),
                start: u32_le(e, 116).unwrap_or(FREE),
                size: u32_le(e, 120).unwrap_or(0),
            }
        })
    }

    pub fn has(&self, name: &str) -> bool {
        self.entries().any(|e| e.name.eq_ignore_ascii_case(name))
    }

    /// A stream's bytes.
    pub fn stream(&self, name: &str) -> Result<Vec<u8>> {
        let e = self.entries().find(|e| e.name.eq_ignore_ascii_case(name)).ok_or(FsErrorCode::NotFound)?;
        let size = (e.size as usize).min(self.b.len());
        if e.size >= MINI_CUTOFF {
            return self.chain(e.start, size);
        }
        let root = self.entries().next().ok_or(FsErrorCode::Damaged)?;
        let mini = self.chain(root.start, (root.size as usize).min(self.b.len()))?;
        let table = self.chain(u32_le(self.b, 60).unwrap_or(FREE), self.b.len())?;
        let mut out = Vec::new();
        let mut id = e.start;
        let mut hops = 0;
        while id < FREE && out.len() < size {
            hops += 1;
            if hops > table.len() / 4 + 1 {
                return Err(FsErrorCode::Damaged);
            }
            let at = (id as usize).checked_mul(MINI).ok_or(FsErrorCode::Damaged)?;
            out.extend_from_slice(mini.get(at..at + MINI).ok_or(FsErrorCode::Damaged)?);
            id = u32_le(&table, id as usize * 4).ok_or(FsErrorCode::Damaged)?;
        }
        out.truncate(size);
        Ok(out)
    }
}

fn sector_at(b: &[u8], sector: usize, id: u32) -> Option<&[u8]> {
    let at = (id as usize).checked_add(1)?.checked_mul(sector)?;
    b.get(at..at.checked_add(sector)?)
}

#[cfg(test)]
pub(crate) mod fixture {
    /// A compound file with one stream of at least 4096 bytes (padded with zeros).
    pub fn wrap(name: &str, stream: &[u8]) -> Vec<u8> {
        let mut data = stream.to_vec();
        data.resize(data.len().max(4096).div_ceil(512) * 512, 0);
        let sectors = data.len() / 512;
        let fat_sectors = (sectors + 1).div_ceil(127).max(1);
        // Sectors: the FAT, the directory, the stream.
        let dir_at = fat_sectors;
        let data_at = dir_at + 1;
        let mut fat = vec![0xFFFF_FFFDu32; fat_sectors];
        fat.push(0xFFFF_FFFE);
        for i in 0..sectors {
            fat.push(if i + 1 == sectors { 0xFFFF_FFFE } else { (data_at + i + 1) as u32 });
        }
        fat.resize(fat_sectors * 128, 0xFFFF_FFFF);
        let mut out = vec![0u8; 512];
        out[..8].copy_from_slice(&super::MAGIC);
        out[24..26].copy_from_slice(&0x3Eu16.to_le_bytes());
        out[26..28].copy_from_slice(&3u16.to_le_bytes());
        out[28..30].copy_from_slice(&0xFFFEu16.to_le_bytes());
        out[30..32].copy_from_slice(&9u16.to_le_bytes());
        out[32..34].copy_from_slice(&6u16.to_le_bytes());
        out[44..48].copy_from_slice(&(fat_sectors as u32).to_le_bytes());
        out[48..52].copy_from_slice(&(dir_at as u32).to_le_bytes());
        out[56..60].copy_from_slice(&4096u32.to_le_bytes());
        out[60..64].copy_from_slice(&0xFFFF_FFFEu32.to_le_bytes());
        out[68..72].copy_from_slice(&0xFFFF_FFFEu32.to_le_bytes());
        for i in 0..109 {
            let id = if i < fat_sectors { i as u32 } else { 0xFFFF_FFFF };
            out[76 + i * 4..80 + i * 4].copy_from_slice(&id.to_le_bytes());
        }
        for v in &fat {
            out.extend_from_slice(&v.to_le_bytes());
        }
        let mut dir = Vec::new();
        for (n, kind, start, size) in
            [("Root Entry", 5u8, 0xFFFF_FFFEu32, 0u32), (name, 2, data_at as u32, data.len() as u32)]
        {
            let mut e = [0u8; 128];
            let units: Vec<u8> = n.encode_utf16().chain([0]).flat_map(u16::to_le_bytes).collect();
            e[..units.len()].copy_from_slice(&units);
            e[64..66].copy_from_slice(&(units.len() as u16).to_le_bytes());
            e[66] = kind;
            e[116..120].copy_from_slice(&start.to_le_bytes());
            e[120..124].copy_from_slice(&size.to_le_bytes());
            dir.extend_from_slice(&e);
        }
        dir.resize(512, 0);
        out.extend_from_slice(&dir);
        out.extend_from_slice(&data);
        out
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn reads_a_stream_by_name() {
        let body: Vec<u8> = (0..9000u32).map(|i| i as u8).collect();
        let f = fixture::wrap("Workbook", &body);
        let c = Cfb::open(&f).unwrap();
        assert!(c.has("workbook") && !c.has("other"));
        assert_eq!(&c.stream("Workbook").unwrap()[..9000], &body[..]);
        assert_eq!(c.stream("nope"), Err(FsErrorCode::NotFound));
    }

    #[test]
    fn looping_chains_end() {
        let mut f = fixture::wrap("Workbook", &vec![1u8; 9000]);
        // Every FAT entry points at sector 2 (the stream's first).
        for i in (512..1024).step_by(4) {
            f[i..i + 4].copy_from_slice(&2u32.to_le_bytes());
        }
        if let Ok(c) = Cfb::open(&f) {
            let _ = c.stream("Workbook");
        }
        // The DIFAT chain loops on itself.
        let mut f = fixture::wrap("Workbook", &vec![1u8; 9000]);
        f[68..72].copy_from_slice(&2u32.to_le_bytes());
        let _ = Cfb::open(&f).map(|c| c.stream("Workbook"));
    }

    #[test]
    fn broken_files_never_panic() {
        let f = fixture::wrap("Workbook", &vec![7u8; 5000]);
        for i in 0..1600 {
            for v in [0u8, 0xFF, 0x7F] {
                let mut bad = f.clone();
                bad[i] = v;
                if let Ok(c) = Cfb::open(&bad) {
                    let _ = c.stream("Workbook");
                }
            }
        }
        for n in (0..f.len()).step_by(97) {
            let _ = Cfb::open(&f[..n]).map(|c| c.stream("Workbook"));
        }
    }
}
