//! Per-session bearer tokens and request ids (brief 9.3).
//!
//! A token is 256 bits from the OS CSPRNG (`getrandom`, `ProcessPrng` on Windows), written
//! as 64 lowercase hex characters: an alphabet that needs no escaping inside
//! `OTEL_EXPORTER_OTLP_HEADERS` (B2 OTEL-18). It lives only in this process's memory and
//! in the child environment: `Token` has no `Display` or `Serialize`, its `Debug` output
//! is redacted, and comparison is constant time.

use std::fmt;

use subtle::ConstantTimeEq;

use crate::SecretToken;

const HEX: &[u8; 16] = b"0123456789abcdef";

fn hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        out.push(char::from(HEX[usize::from(b >> 4)]));
        out.push(char::from(HEX[usize::from(b & 0x0f)]));
    }
    out
}

fn random_hex<const N: usize>() -> Result<String, getrandom::Error> {
    let mut raw = [0u8; N];
    getrandom::fill(&mut raw)?;
    Ok(hex(&raw))
}

pub(crate) struct Token {
    hex: String,
}

impl Token {
    /// A fresh token from the OS CSPRNG.
    pub(crate) fn generate() -> Result<Token, getrandom::Error> {
        Ok(Token { hex: random_hex::<32>()? })
    }

    /// Constant-time comparison with a presented credential. A length mismatch returns
    /// false without comparing (the length is not secret).
    pub(crate) fn matches(&self, presented: &[u8]) -> bool {
        presented.ct_eq(self.hex.as_bytes()).into()
    }

    /// The copy handed to the spawn environment builder.
    pub(crate) fn to_secret(&self) -> SecretToken {
        SecretToken::new(self.hex.clone())
    }
}

impl fmt::Debug for Token {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Token([redacted])")
    }
}

/// A fresh id for an open decision request: 128 random bits as 32 hex characters.
pub(crate) fn request_id() -> Result<String, getrandom::Error> {
    random_hex::<16>()
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    const TOKEN_HEX_LEN: usize = 64;

    fn is_token_shaped(s: &str) -> bool {
        s.len() == TOKEN_HEX_LEN && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    }

    #[test]
    fn tokens_are_hex_unique_constant_time_and_redacted() {
        let a = Token::generate().unwrap();
        let b = Token::generate().unwrap();
        assert!(is_token_shaped(a.to_secret().expose()));
        assert_ne!(a.to_secret().expose(), b.to_secret().expose());
        assert!(a.matches(a.to_secret().expose().as_bytes()));
        assert!(!a.matches(b.to_secret().expose().as_bytes()));
        assert!(!a.matches(b""));
        assert!(!a.matches(&a.to_secret().expose().as_bytes()[..63]));
        assert_eq!(format!("{a:?}"), "Token([redacted])");
        assert_eq!(format!("{:?}", a.to_secret()), "SecretToken([redacted])");
    }

    #[test]
    fn request_ids_are_unique_hex() {
        let a = request_id().unwrap();
        let b = request_id().unwrap();
        assert_eq!(a.len(), 32);
        assert_ne!(a, b);
        assert_eq!(hex(&[0x00, 0xab, 0xff]), "00abff");
    }
}
