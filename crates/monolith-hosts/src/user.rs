//! Who a sign-in is, by the host's own answer.

use monolith_core::git_profile::clean_name;
use monolith_core::{ApiAccess, HostKind, HostUser};
use serde_json::Value;

use crate::avatars::on_host;
use crate::client::{Answer, Auth, Client, HostError};

/// The base of a host's interface.
pub fn api_base(kind: HostKind, address: &str) -> String {
    let host = address.split('/').next().unwrap_or(address);
    match kind {
        HostKind::Github if host == "github.com" => "https://api.github.com".into(),
        HostKind::Github => format!("https://{host}/api/v3"),
        HostKind::Gitlab => format!("https://{host}/api/v4"),
        HostKind::Bitbucket if host == "bitbucket.org" => "https://api.bitbucket.org/2.0".into(),
        HostKind::Bitbucket => format!("https://{host}/rest/api/latest"),
    }
}

/// A text field of an answer.
fn text(value: &Value, key: &str) -> Option<String> {
    match value.get(key)? {
        Value::String(s) if !s.is_empty() => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

/// An e-mail address the host gave, when it looks like one.
fn email(value: Option<String>) -> Option<String> {
    let email = value?.trim().to_string();
    (email.len() <= 254 && email.contains('@') && !email.contains(char::is_whitespace)).then_some(email)
}

fn user(login: Option<String>, id: Option<String>, email_of: Option<String>, api: ApiAccess) -> HostUser {
    HostUser {
        login: login.map(|l| clean_name(&l)).unwrap_or_default(),
        id: id.map(|i| clean_name(&i)).filter(|i| !i.is_empty()),
        email: email(email_of),
        api,
        avatar: None,
    }
}

/// The account's picture in an answer, when it is on the host (another service's, Gravatar's,
/// is not the host's word).
pub fn picture_of(kind: HostKind, address: &str, url: Option<&str>) -> Option<String> {
    let url = url?.trim();
    (url.len() <= 2048 && on_host(url, kind, address)).then(|| url.to_string())
}

/// The same, with the picture the answer names at `pointer`.
fn pictured(found: HostUser, kind: HostKind, address: &str, json: &Value, pointer: &str) -> HostUser {
    let avatar = picture_of(kind, address, json.pointer(pointer).and_then(Value::as_str));
    HostUser { avatar, ..found }
}

/// The account a sign-in is of. An empty `login`: the host would not say.
pub fn current_user(client: &Client, kind: HostKind, address: &str, auth: &Auth<'_>) -> Result<HostUser, HostError> {
    let base = api_base(kind, address);
    let host = address.split('/').next().unwrap_or(address);
    match kind {
        HostKind::Github => {
            let answer = client.get(&format!("{base}/user"), auth)?;
            let json = answer.json()?;
            let api = match &answer.scopes {
                // Fine-grained tokens and apps name no scopes.
                None => ApiAccess::Full,
                Some(scopes) if scopes.split(',').any(|s| s.trim() == "repo") => ApiAccess::Full,
                Some(_) => ApiAccess::GitOnly,
            };
            let found = user(text(&json, "login"), text(&json, "id"), text(&json, "email"), api);
            Ok(pictured(found, kind, address, &json, "/avatar_url"))
        }
        HostKind::Gitlab => gitlab(client, &base, host, auth).map(|(found, json)| match json {
            Some(json) => pictured(found, kind, address, &json, "/avatar_url"),
            None => found,
        }),
        HostKind::Bitbucket if host == "bitbucket.org" => {
            let json = client.get(&format!("{base}/user"), auth)?.json()?;
            let login = text(&json, "username").or_else(|| text(&json, "nickname"));
            let id = text(&json, "account_id").or_else(|| text(&json, "uuid"));
            Ok(pictured(user(login, id, None, ApiAccess::Full), kind, address, &json, "/links/avatar/href"))
        }
        HostKind::Bitbucket => {
            let answer = client.get(&format!("https://{host}/plugins/servlet/applinks/whoami"), auth)?;
            let login = String::from_utf8_lossy(&answer.body).trim().to_string();
            if login.is_empty() || login.contains(['<', '>', '\n']) {
                return Err(HostError::Unauthorized);
            }
            Ok(user(Some(login), None, None, ApiAccess::Full))
        }
    }
}

/// GitLab: `/user`, with its answer; a browser sign-in (Git Credential Manager's) may read
/// repositories only, so its account is found through the token's own record and the public
/// profile.
fn gitlab(client: &Client, base: &str, host: &str, auth: &Auth<'_>) -> Result<(HostUser, Option<Value>), HostError> {
    match client.get(&format!("{base}/user"), auth) {
        Ok(answer) => {
            let json = answer.json()?;
            let api = match client.get(&format!("{base}/personal_access_tokens/self"), auth).and_then(|a| a.json()) {
                Ok(token) => {
                    let scopes = token.get("scopes").and_then(Value::as_array).cloned().unwrap_or_default();
                    let reads = scopes.iter().any(|s| matches!(s.as_str(), Some("api" | "read_api")));
                    if reads { ApiAccess::Full } else { ApiAccess::GitOnly }
                }
                Err(_) => ApiAccess::Unknown,
            };
            let mail =
                text(&json, "commit_email").or_else(|| text(&json, "email")).or_else(|| text(&json, "public_email"));
            Ok((user(text(&json, "username"), text(&json, "id"), mail, api), Some(json)))
        }
        Err(HostError::Forbidden { .. }) => {
            let info = client.get(&format!("https://{host}/oauth/token/info"), auth)?.json()?;
            let id = text(&info, "resource_owner_id").ok_or(HostError::Answer)?;
            let scopes: Vec<String> = match info.get("scope").or_else(|| info.get("scopes")) {
                Some(Value::Array(list)) => list.iter().filter_map(|v| v.as_str().map(str::to_string)).collect(),
                Some(Value::String(s)) => s.split_whitespace().map(str::to_string).collect(),
                _ => Vec::new(),
            };
            let api =
                if scopes.iter().any(|s| s == "api" || s == "read_api") { ApiAccess::Full } else { ApiAccess::GitOnly };
            // The public profile names the account; a host that keeps it private leaves it out.
            let profile =
                client.get(&format!("{base}/users/{id}"), &Auth::None).ok().and_then(|a: Answer| a.json().ok());
            let login = profile.as_ref().and_then(|j| text(j, "username"));
            Ok((user(login, Some(id), None, api), profile))
        }
        Err(e) => Err(e),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_kind_has_its_base() {
        for (kind, address, base) in [
            (HostKind::Github, "github.com", "https://api.github.com"),
            (HostKind::Github, "code.example.com", "https://code.example.com/api/v3"),
            (HostKind::Gitlab, "git.example.com:8443", "https://git.example.com:8443/api/v4"),
            (HostKind::Bitbucket, "bitbucket.org", "https://api.bitbucket.org/2.0"),
            (HostKind::Bitbucket, "git.example.com", "https://git.example.com/rest/api/latest"),
        ] {
            assert_eq!(api_base(kind, address), base, "{kind:?} {address}");
        }
    }

    #[test]
    fn a_picture_counts_only_on_the_host() {
        let gh = |url| picture_of(HostKind::Github, "github.com", Some(url));
        assert_eq!(
            gh("https://avatars.githubusercontent.com/u/42?v=4").as_deref(),
            Some("https://avatars.githubusercontent.com/u/42?v=4")
        );
        assert_eq!(gh("https://secure.gravatar.com/avatar/x"), None);
        assert_eq!(gh("http://avatars.githubusercontent.com/u/42"), None);
        let gl =
            picture_of(HostKind::Gitlab, "gitlab.com", Some("https://gitlab.com/uploads/-/system/user/avatar/1/a.png"));
        assert!(gl.is_some());
        assert_eq!(picture_of(HostKind::Bitbucket, "bitbucket.org", None), None);
    }
}
