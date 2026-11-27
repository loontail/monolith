//! The production code of a crate, for the tests that scan it (hard constraint 4's call
//! sites and the like): every `.rs` file under `src` without its `#[cfg(test)]` items, and
//! without the files that are test modules (declared `#[cfg(test)] mod name;`).
//!
//! A file is not cut at its first `#[cfg(test)]`: a test module declared near the top, or a
//! test-only helper, would hide the rest of the file from the scan. An item ends where its
//! brackets close (strings, characters and comments skipped), or at its `;`.
//!
//! The adapter crate keeps the same file (`monolith-adapter-claude/src/source_scan.rs`): test
//! code of one crate cannot reach the other's.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::path::{Path, PathBuf};

/// `(path, code)` of every production source file of this crate.
pub(crate) fn production_sources() -> Vec<(String, String)> {
    let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut files = Vec::new();
    walk(&src, &mut files);
    let texts: Vec<(PathBuf, String)> = files
        .into_iter()
        .map(|path| {
            let text = std::fs::read_to_string(&path).unwrap().replace("\r\n", "\n");
            (path, text)
        })
        .collect();
    let test_modules: Vec<PathBuf> = texts.iter().flat_map(|(path, text)| test_modules(path, text)).collect();
    texts
        .into_iter()
        .filter(|(path, _)| !test_modules.iter().any(|m| *path == m.with_extension("rs") || path.starts_with(m)))
        .map(|(path, text)| (path.display().to_string(), production_code(&text)))
        .collect()
}

fn walk(dir: &Path, out: &mut Vec<PathBuf>) {
    for entry in std::fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            walk(&path, out);
        } else if path.extension().is_some_and(|e| e == "rs") {
            out.push(path);
        }
    }
}

/// The modules `path` declares as test-only (`#[cfg(test)] mod name;`), as paths without an
/// extension: `<dir>/name` (its file is `<dir>/name.rs`, or a folder of that name).
fn test_modules(path: &Path, text: &str) -> Vec<PathBuf> {
    let own = matches!(path.file_name().and_then(|n| n.to_str()), Some("mod.rs" | "lib.rs" | "main.rs"));
    let dir = match (own, path.parent(), path.file_stem()) {
        (true, Some(parent), _) => parent.to_path_buf(),
        (false, Some(parent), Some(stem)) => parent.join(stem),
        _ => return Vec::new(),
    };
    let lines: Vec<&str> = text.lines().map(str::trim).collect();
    let mut out = Vec::new();
    for (i, line) in lines.iter().enumerate() {
        let Some(rest) = line.strip_prefix("#[cfg(test)]") else { continue };
        let item = if rest.trim().is_empty() { lines.get(i + 1).copied().unwrap_or("") } else { rest.trim() };
        let item = item.strip_prefix("pub(crate) ").or_else(|| item.strip_prefix("pub ")).unwrap_or(item);
        if let Some(name) = item.strip_prefix("mod ").and_then(|m| m.strip_suffix(';')) {
            out.push(dir.join(name.trim()));
        }
    }
    out
}

const TEST_ATTRIBUTE: &str = "#[cfg(test)]";

/// `text` without its `#[cfg(test)]` items, wherever they are in the file.
pub(crate) fn production_code(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(at) = test_attribute(rest) {
        out.push_str(&rest[..at]);
        let after = at + TEST_ATTRIBUTE.len();
        rest = &rest[after + item_len(&rest[after..])..];
    }
    out.push_str(rest);
    out
}

/// Where the next `#[cfg(test)]` that begins a line is.
fn test_attribute(text: &str) -> Option<usize> {
    let mut start = 0;
    for line in text.split_inclusive('\n') {
        let t = line.trim_start();
        if t.starts_with(TEST_ATTRIBUTE) {
            return Some(start + line.len() - t.len());
        }
        start += line.len();
    }
    None
}

/// The length of the item at the start of `s` (its further attributes included): up to its
/// `;`, or up to the `}` that closes its brackets (and a `;` right after it).
fn item_len(s: &str) -> usize {
    let chars: Vec<(usize, char)> = s.char_indices().collect();
    let at = |i: usize| chars.get(i).map(|c| c.1);
    let ident = |c: Option<char>| c.is_some_and(|c| c.is_alphanumeric() || c == '_');
    // A raw string starts at an `r` (or a `br`) that no identifier runs into.
    let raw_start = |i: usize| match i.checked_sub(1).and_then(at) {
        Some('b') => !ident(i.checked_sub(2).and_then(at)),
        prev => !ident(prev),
    };
    let mut depth = 0usize;
    let mut i = 0;
    while i < chars.len() {
        let (pos, c) = chars[i];
        match c {
            '/' if at(i + 1) == Some('/') => {
                while i < chars.len() && chars[i].1 != '\n' {
                    i += 1;
                }
            }
            '/' if at(i + 1) == Some('*') => {
                let mut nested = 0usize;
                while i < chars.len() {
                    if chars[i].1 == '/' && at(i + 1) == Some('*') {
                        nested += 1;
                        i += 1;
                    } else if chars[i].1 == '*' && at(i + 1) == Some('/') {
                        nested -= 1;
                        i += 1;
                        if nested == 0 {
                            break;
                        }
                    }
                    i += 1;
                }
            }
            '"' => {
                i += 1;
                while i < chars.len() && chars[i].1 != '"' {
                    if chars[i].1 == '\\' {
                        i += 1;
                    }
                    i += 1;
                }
            }
            'r' if raw_start(i) => {
                let mut j = i + 1;
                while at(j) == Some('#') {
                    j += 1;
                }
                if at(j) == Some('"') {
                    let hashes = j - i - 1;
                    i = j + 1;
                    while i < chars.len() {
                        if chars[i].1 == '"' && (1..=hashes).all(|k| at(i + k) == Some('#')) {
                            i += hashes;
                            break;
                        }
                        i += 1;
                    }
                }
            }
            // An escaped character: its quote, the backslash and the escaped one, then the rest.
            '\'' if at(i + 1) == Some('\\') => {
                i += 3;
                while i < chars.len() && chars[i].1 != '\'' {
                    i += 1;
                }
            }
            // A character such as '{' (a lifetime has no closing quote right after one character).
            '\'' if at(i + 2) == Some('\'') => i += 2,
            '{' | '[' | '(' => depth += 1,
            '}' | ']' | ')' => {
                depth = depth.saturating_sub(1);
                if depth == 0 && c == '}' {
                    let mut j = i + 1;
                    while at(j).is_some_and(|c| c == ' ' || c == '\t') {
                        j += 1;
                    }
                    return if at(j) == Some(';') { chars[j].0 + 1 } else { pos + 1 };
                }
            }
            ';' if depth == 0 => return pos + 1,
            _ => {}
        }
        i += 1;
    }
    s.len()
}

#[test]
fn test_items_go_wherever_they_are_and_the_rest_stays() {
    let text = r##"use a;
#[cfg(test)]
mod host_tests;
#[cfg(test)]
use b::{
    c,
};

fn kept() {
    one();
}

#[cfg(test)]
#[allow(dead_code)]
fn helper() -> char {
    let json = r#"{
}
"#;
    let s = "} \" }";
    // }
    /* } */
    let _x: &'static str = "";
    '}'
}

impl X {
    #[cfg(test)]
    fn inner() {}

    fn also_kept() {
        two();
    }
}

#[cfg(test)]
pub(crate) mod tests {
    const HOOKS: &str = r#"{
  "hooks": {}
}
"#;
    fn t() {
        three();
    }
}

fn after_the_tests() {
    four();
}
"##;
    let code = production_code(text);
    for kept in ["use a;", "one();", "two();", "four();", "fn also_kept()", "impl X {"] {
        assert!(code.contains(kept), "{kept} is production code:\n{code}");
    }
    for gone in ["host_tests", "use b", "c,", "helper", "inner", "three();", "mod tests", "HOOKS", "static"] {
        assert!(!code.contains(gone), "{gone} is test code:\n{code}");
    }
    let modules = test_modules(Path::new("src/git_profiles/mod.rs"), text);
    assert_eq!(modules, [Path::new("src/git_profiles").join("host_tests")], "an inline test module is no file");
    let declared = test_modules(Path::new("src/link.rs"), "#[cfg(test)]\nmod tests;\n");
    assert_eq!(declared, [Path::new("src/link").join("tests")]);
}
