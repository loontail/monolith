//! Deterministic pseudo-random numbers (splitmix64). With `FAKE_CLAUDE_SEED` every id,
//! reply text and flood line is reproducible; without it the seed comes from the OS.

use uuid::Uuid;

#[derive(Debug, Clone)]
pub struct Rng(u64);

impl Rng {
    pub fn new(seed: u64) -> Self {
        Rng(seed)
    }

    /// `FAKE_CLAUDE_SEED` as a number, or any other string hashed (FNV-1a); a random seed
    /// when unset. Returns the generator and the seed that was used.
    pub fn from_env() -> (Self, Option<u64>) {
        match std::env::var("FAKE_CLAUDE_SEED") {
            Ok(s) if !s.trim().is_empty() => {
                let seed = s.trim().parse::<u64>().unwrap_or_else(|_| fnv1a(s.trim().as_bytes()));
                (Rng::new(seed), Some(seed))
            }
            _ => {
                let r = Uuid::new_v4().as_u128();
                (Rng::new((r as u64) ^ ((r >> 64) as u64)), None)
            }
        }
    }

    pub fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    /// A value in `0..n` (`n > 0`).
    pub fn below(&mut self, n: u64) -> u64 {
        if n == 0 { 0 } else { self.next_u64() % n }
    }

    /// A version-4 UUID built from this generator's bytes.
    pub fn uuid(&mut self) -> String {
        let mut bytes = [0u8; 16];
        bytes[..8].copy_from_slice(&self.next_u64().to_le_bytes());
        bytes[8..].copy_from_slice(&self.next_u64().to_le_bytes());
        uuid::Builder::from_random_bytes(bytes).into_uuid().to_string()
    }

    /// `n` lower-case hex characters.
    pub fn hex(&mut self, n: usize) -> String {
        let mut s = String::with_capacity(n + 16);
        while s.len() < n {
            s.push_str(&format!("{:016x}", self.next_u64()));
        }
        s.truncate(n);
        s
    }

    /// A derived generator, so a sub-stream (for example the flood text) does not shift
    /// the ids that follow.
    pub fn fork(&mut self) -> Rng {
        Rng(self.next_u64())
    }
}

/// 64-bit FNV-1a.
pub fn fnv1a(bytes: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in bytes {
        h ^= u64::from(*b);
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    h
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn same_seed_same_stream() {
        let mut a = Rng::new(42);
        let mut b = Rng::new(42);
        assert_eq!(a.uuid(), b.uuid());
        assert_eq!(a.hex(24), b.hex(24));
        let u = Rng::new(7).uuid();
        assert_eq!(Uuid::parse_str(&u).unwrap().get_version_num(), 4);
    }
}
