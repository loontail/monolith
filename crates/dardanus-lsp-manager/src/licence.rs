//! Licences of catalog entries against the list Dardanus itself ships under (brief §12.4,
//! `deny.toml` `[licenses].allow`; a test keeps the two equal).
//!
//! A server off the list is still offered: the user downloads it from its publisher with a
//! click and it runs as a separate program over stdio, so Dardanus neither redistributes nor
//! links it (the lead's reading in docs/design/ide-program.md W4-12, not legal advice). It is
//! flagged instead: the UI shows the licence with a notice before the download, and such a
//! binary never goes into an installer, an offline bundle or THIRD_PARTY_NOTICES (ADR 0012).

/// brief §12.4, the same list as `deny.toml` `[licenses].allow`.
pub const ALLOWED: &[&str] = &[
    "MIT",
    "Apache-2.0",
    "Apache-2.0 WITH LLVM-exception",
    "BSD-2-Clause",
    "BSD-3-Clause",
    "ISC",
    "Zlib",
    "MPL-2.0",
    "Unicode-3.0",
    "CC0-1.0",
    "BSL-1.0",
    "0BSD",
];

/// A parsed SPDX licence expression (`OR`, `AND`, `WITH`, parentheses).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Expr {
    /// One licence id, with its exception when there is one (`Apache-2.0 WITH LLVM-exception`).
    Id(String),
    And(Box<Expr>, Box<Expr>),
    Or(Box<Expr>, Box<Expr>),
}

#[derive(Debug, PartialEq, Eq, thiserror::Error)]
pub enum LicenceError {
    #[error("empty licence expression")]
    Empty,
    #[error("unexpected {0:?} in the licence expression")]
    Unexpected(String),
    #[error("the licence expression ends early")]
    Truncated,
}

fn tokens(expr: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut word = String::new();
    for c in expr.chars() {
        match c {
            '(' | ')' => {
                if !word.is_empty() {
                    out.push(std::mem::take(&mut word));
                }
                out.push(c.to_string());
            }
            c if c.is_whitespace() => {
                if !word.is_empty() {
                    out.push(std::mem::take(&mut word));
                }
            }
            c => word.push(c),
        }
    }
    if !word.is_empty() {
        out.push(word);
    }
    out
}

fn is_id(t: &str) -> bool {
    !t.is_empty() && t.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '+'))
}

struct Parser {
    tokens: Vec<String>,
    at: usize,
}

impl Parser {
    fn peek(&self) -> Option<&str> {
        self.tokens.get(self.at).map(String::as_str)
    }

    fn next(&mut self) -> Option<String> {
        let t = self.tokens.get(self.at).cloned();
        self.at += 1;
        t
    }

    fn or(&mut self) -> Result<Expr, LicenceError> {
        let mut left = self.and()?;
        while self.peek() == Some("OR") {
            self.next();
            left = Expr::Or(Box::new(left), Box::new(self.and()?));
        }
        Ok(left)
    }

    fn and(&mut self) -> Result<Expr, LicenceError> {
        let mut left = self.with()?;
        while self.peek() == Some("AND") {
            self.next();
            left = Expr::And(Box::new(left), Box::new(self.with()?));
        }
        Ok(left)
    }

    fn with(&mut self) -> Result<Expr, LicenceError> {
        let atom = self.atom()?;
        if self.peek() == Some("WITH") {
            self.next();
            let Expr::Id(id) = atom else { return Err(LicenceError::Unexpected("WITH".into())) };
            let exception = self.next().ok_or(LicenceError::Truncated)?;
            if !is_id(&exception) || matches!(exception.as_str(), "AND" | "OR" | "WITH") {
                return Err(LicenceError::Unexpected(exception));
            }
            return Ok(Expr::Id(format!("{id} WITH {exception}")));
        }
        Ok(atom)
    }

    fn atom(&mut self) -> Result<Expr, LicenceError> {
        match self.next() {
            None => Err(LicenceError::Truncated),
            Some(t) if t == "(" => {
                let inner = self.or()?;
                match self.next() {
                    Some(t) if t == ")" => Ok(inner),
                    Some(t) => Err(LicenceError::Unexpected(t)),
                    None => Err(LicenceError::Truncated),
                }
            }
            Some(t) if is_id(&t) && !matches!(t.as_str(), "AND" | "OR" | "WITH") => Ok(Expr::Id(t)),
            Some(t) => Err(LicenceError::Unexpected(t)),
        }
    }
}

/// Parses an SPDX expression (`WITH` binds tighter than `AND`, `AND` tighter than `OR`).
pub fn parse(expr: &str) -> Result<Expr, LicenceError> {
    let tokens = tokens(expr);
    if tokens.is_empty() {
        return Err(LicenceError::Empty);
    }
    let mut p = Parser { tokens, at: 0 };
    let e = p.or()?;
    match p.next() {
        None => Ok(e),
        Some(t) => Err(LicenceError::Unexpected(t)),
    }
}

fn satisfied(e: &Expr) -> bool {
    match e {
        Expr::Id(id) => ALLOWED.contains(&id.as_str()),
        Expr::And(a, b) => satisfied(a) && satisfied(b),
        Expr::Or(a, b) => satisfied(a) || satisfied(b),
    }
}

/// The expression can be satisfied from [`ALLOWED`] (an `OR` needs one side, an `AND` both).
pub fn allowed(expr: &str) -> Result<bool, LicenceError> {
    parse(expr).map(|e| satisfied(&e))
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn expressions_parse_and_are_judged_against_the_list() {
        assert_eq!(allowed("MIT"), Ok(true));
        assert_eq!(allowed("MIT OR Apache-2.0"), Ok(true));
        assert_eq!(allowed("Apache-2.0 WITH LLVM-exception"), Ok(true));
        assert_eq!(allowed("GPL-3.0-only"), Ok(false));
        assert_eq!(allowed("GPL-3.0-or-later OR MIT"), Ok(true));
        assert_eq!(allowed("EPL-2.0"), Ok(false));
        assert_eq!(allowed("MIT AND EPL-2.0"), Ok(false));
        assert_eq!(allowed("(MIT OR GPL-2.0) AND ISC"), Ok(true));
        assert_eq!(allowed("GPL-2.0 WITH Classpath-exception-2.0"), Ok(false));
        assert_eq!(allowed(""), Err(LicenceError::Empty));
        assert!(allowed("MIT OR").is_err());
        assert!(allowed("(MIT").is_err());
        assert!(allowed("MIT Apache-2.0").is_err());
        assert!(allowed("WITH MIT").is_err());
    }

    /// The list here is exactly deny.toml's (brief §12.4): one policy for code and servers.
    #[test]
    fn the_list_is_deny_toml_s() {
        let deny: toml::Table = toml::from_str(include_str!("../../../deny.toml")).unwrap();
        let allow: Vec<&str> =
            deny["licenses"]["allow"].as_array().unwrap().iter().map(|v| v.as_str().unwrap()).collect();
        assert_eq!(allow, ALLOWED);
    }
}
