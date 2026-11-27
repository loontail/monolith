//! External links (hard constraint 2): only http(s) URLs with a host, no credentials, no
//! control characters, bounded length. The UI shows the full URL and asks first; this
//! is the second check, on the Rust side.

use tauri::Url;

pub const MAX_URL_LEN: usize = 8 * 1024;

/// Bidi overrides, zero-width characters and soft hyphens: they make the URL shown in
/// the confirm dialog differ from the one that is opened.
fn is_invisible(c: char) -> bool {
    matches!(c, '\u{00ad}' | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{2064}' | '\u{2066}'..='\u{2069}' | '\u{feff}')
}

#[derive(Debug, PartialEq, Eq, thiserror::Error)]
pub enum LinkError {
    #[error("the link is too long")]
    TooLong,
    #[error("the link contains whitespace or control characters")]
    BadCharacters,
    #[error("the link is not a valid URL")]
    Malformed,
    #[error("only http and https links can be opened")]
    Scheme,
    #[error("the link has no host")]
    NoHost,
    #[error("links with a user name or password are not opened")]
    Credentials,
}

/// Parses and checks a link; returns the normalized URL that is handed to the browser.
pub fn validate_external_url(raw: &str) -> Result<Url, LinkError> {
    if raw.len() > MAX_URL_LEN {
        return Err(LinkError::TooLong);
    }
    if raw.chars().any(|c| c.is_control() || c.is_whitespace() || is_invisible(c)) {
        return Err(LinkError::BadCharacters);
    }
    let url = Url::parse(raw).map_err(|_| LinkError::Malformed)?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(LinkError::Scheme);
    }
    if url.host_str().is_none_or(str::is_empty) {
        return Err(LinkError::NoHost);
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(LinkError::Credentials);
    }
    Ok(url)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_plain_web_links() {
        assert_eq!(validate_external_url("https://tauri.app").unwrap().as_str(), "https://tauri.app/");
        assert!(validate_external_url("http://example.com/a?b=c#d").is_ok());
        assert!(validate_external_url("https://xn--80ak6aa92e.com/").is_ok());
    }

    #[test]
    fn refuses_everything_else() {
        assert_eq!(validate_external_url("javascript:alert(1)"), Err(LinkError::Scheme));
        assert_eq!(validate_external_url("file:///C:/Windows/System32/calc.exe"), Err(LinkError::Scheme));
        assert_eq!(validate_external_url("data:text/html,<b>x</b>"), Err(LinkError::Scheme));
        assert_eq!(validate_external_url("ms-settings:privacy"), Err(LinkError::Scheme));
        assert_eq!(validate_external_url("tauri://localhost/"), Err(LinkError::Scheme));
        assert_eq!(validate_external_url("https://user:pw@example.com/"), Err(LinkError::Credentials));
        assert_eq!(validate_external_url("https://example.com@evil.example/"), Err(LinkError::Credentials));
        assert_eq!(validate_external_url("https://exa mple.com/"), Err(LinkError::BadCharacters));
        assert_eq!(validate_external_url("https://example.com/\u{202e}txt"), Err(LinkError::BadCharacters));
        assert_eq!(validate_external_url("https://exa\u{200b}mple.com/"), Err(LinkError::BadCharacters));
        assert_eq!(validate_external_url("https://example.com/\n"), Err(LinkError::BadCharacters));
        assert_eq!(validate_external_url("not a url"), Err(LinkError::BadCharacters));
        assert_eq!(validate_external_url("relative/path"), Err(LinkError::Malformed));
        let long = format!("https://example.com/{}", "a".repeat(MAX_URL_LEN));
        assert_eq!(validate_external_url(&long), Err(LinkError::TooLong));
    }
}
