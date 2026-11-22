//! Safe FTS5 MATCH expressions from user input.
//!
//! User input never reaches FTS5 as query syntax: every term is quoted, so operators
//! (`AND`, `OR`, `NOT`, `NEAR`), column filters, `^`, `*`, parentheses and stray quotes
//! are searched as plain text.

/// Longer input is cut (search box text, not documents).
const MAX_INPUT_CHARS: usize = 512;
/// More terms than this are ignored.
const MAX_TERMS: usize = 16;

/// Every whitespace-separated term as a quoted prefix phrase (`"term"*`), implicitly
/// AND-ed. `None` when no term can produce a token.
pub(crate) fn match_expression(input: &str) -> Option<String> {
    let cleaned = clean(input);
    let terms: Vec<String> = cleaned
        .split_whitespace()
        .filter(|term| has_token(term))
        .take(MAX_TERMS)
        .map(|term| format!("{}*", quote(term)))
        .collect();
    if terms.is_empty() { None } else { Some(terms.join(" ")) }
}

/// The whole input as one quoted phrase: the fallback if the term query is refused.
pub(crate) fn phrase_expression(input: &str) -> Option<String> {
    let cleaned = clean(input);
    let phrase = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    if has_token(&phrase) { Some(quote(&phrase)) } else { None }
}

/// Control characters (NUL included) become spaces.
fn clean(input: &str) -> String {
    input.chars().take(MAX_INPUT_CHARS).map(|c| if c.is_control() { ' ' } else { c }).collect()
}

/// The unicode61 tokenizer keeps letters and digits; a term without any yields no token.
fn has_token(term: &str) -> bool {
    term.chars().any(char::is_alphanumeric)
}

fn quote(text: &str) -> String {
    format!("\"{}\"", text.replace('"', "\"\""))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn terms_are_quoted_prefix_phrases() {
        assert_eq!(match_expression("fix login").as_deref(), Some(r#""fix"* "login"*"#));
        assert_eq!(match_expression(r#"say "hi"#).as_deref(), Some(r#""say"* """hi"*"#));
        assert_eq!(match_expression("NEAR(a b)").as_deref(), Some(r#""NEAR(a"* "b)"*"#));
        assert_eq!(match_expression("  * ( ) \" : - "), None);
        assert_eq!(match_expression(""), None);
        assert_eq!(match_expression("a\0b").as_deref(), Some(r#""a"* "b"*"#));
        assert_eq!(match_expression(&"w ".repeat(100)).map(|q| q.matches('*').count()), Some(MAX_TERMS));
    }

    #[test]
    fn phrase_fallback_is_one_quoted_phrase() {
        assert_eq!(phrase_expression(r#" a  "b" "#).as_deref(), Some(r#""a ""b""""#));
        assert_eq!(phrase_expression("()"), None);
    }
}
