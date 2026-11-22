//! Per-run bearer tokens (brief §9.3).
//!
//! 256 bits from the OS CSPRNG, written as 64 lowercase hex characters. A token lives
//! only in this process's memory and in the child environment: it has no `Display`,
//! no `Serialize`, and its `Debug` output is redacted, so it cannot reach a log line,
//! a summary, a generated file or a fixture by accident. Comparison is constant time.

use std::fmt;

use subtle::ConstantTimeEq;

#[derive(Clone)]
pub struct Token {
    hex: String,
}

impl Token {
    /// A fresh token from the OS CSPRNG (`getrandom`, which uses `ProcessPrng` on
    /// Windows).
    pub fn generate() -> anyhow::Result<Self> {
        let mut raw = [0u8; 32];
        getrandom::fill(&mut raw)
            .map_err(|e| anyhow::anyhow!("the OS random number generator failed: {e}"))?;
        let mut hex = String::with_capacity(64);
        for b in raw {
            hex.push(char::from(b"0123456789abcdef"[usize::from(b >> 4)]));
            hex.push(char::from(b"0123456789abcdef"[usize::from(b & 0x0f)]));
        }
        Ok(Token { hex })
    }

    /// The secret value, for the child environment and for leak checks only.
    pub fn expose(&self) -> &str {
        &self.hex
    }

    /// Constant-time comparison with a presented credential. A length mismatch returns
    /// false without comparing (the length is not secret).
    pub fn matches(&self, presented: &[u8]) -> bool {
        presented.ct_eq(self.hex.as_bytes()).into()
    }
}

impl fmt::Debug for Token {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Token(<redacted>)")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokens_are_hex_unique_and_redacted() {
        let a = Token::generate().unwrap();
        let b = Token::generate().unwrap();
        assert!(bridge_probe::is_token_shaped(a.expose()));
        assert_ne!(a.expose(), b.expose());
        assert!(a.matches(a.expose().as_bytes()));
        assert!(!a.matches(b.expose().as_bytes()));
        assert!(!a.matches(b""));
        assert_eq!(format!("{a:?}"), "Token(<redacted>)");
    }
}
