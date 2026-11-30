//! Who a sign-in is, by the host's own answer.

use monolith_core::git_profile::clean_name;
use monolith_core::{ApiAccess, HostKind, HostUser};
use serde_json::Value;

use crate::avatars::on_host;
use crate::client::{Answer, Auth, Client, HostError};

/// The base of a host's interface; `None` for a host that has none Monolith knows.
pub fn api_base(kind: HostKind, address: &str) -> Option<String> {
    let host = address.split('/').next().unwrap_or(address);
    match kind {
        HostKind::Github if host == "github.com" => Some("https://api.github.com".into()),
        HostKind::Github => Some(format!("https://{host}/api/v3")),
        HostKind::Gitlab => Some(format!("https://{host}/api/v4")),
        HostKind::Bitbucket if host == "bitbucket.org" => Some("https://api.bitbucket.org/2.0".into()),
        HostKind::Bitbucket => Some(format!("https://{host}/rest/api/latest")),
        HostKind::Gitea => Some(format!("https://{host}/api/v1")),
        HostKind::AzureDevops => {
            let org = address.split_once('/').map(|(_, o)| o.trim_matches('/')).filter(|o| !o.is_empty())?;
            Some(format!("https://dev.azure.com/{org}"))
        }
        HostKind::Ssh | HostKind::Https => None,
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

fn user(
    login: Option<String>,
    id: Option<String>,
    email_of: Option<String>,
    api: ApiAccess,
    flavour: Option<String>,
) -> HostUser {
    HostUser {
        login: login.map(|l| clean_name(&l)).unwrap_or_default(),
        id: id.map(|i| clean_name(&i)).filter(|i| !i.is_empty()),
        email: email(email_of),
        api,
        flavour,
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
    let base = api_base(kind, address).ok_or(HostError::Invalid)?;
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
            let found = user(text(&json, "login"), text(&json, "id"), text(&json, "email"), api, None);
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
            Ok(pictured(user(login, id, None, ApiAccess::Full, None), kind, address, &json, "/links/avatar/href"))
        }
        HostKind::Bitbucket => {
            let answer = client.get(&format!("https://{host}/plugins/servlet/applinks/whoami"), auth)?;
            let login = String::from_utf8_lossy(&answer.body).trim().to_string();
            if login.is_empty() || login.contains(['<', '>', '\n']) {
                return Err(HostError::Unauthorized);
            }
            Ok(user(Some(login), None, None, ApiAccess::Full, None))
        }
        HostKind::Gitea => {
            let json = client.get(&format!("{base}/user"), auth)?.json()?;
            let forgejo = client.get(&format!("https://{host}/api/forgejo/v1/version"), &Auth::None).is_ok();
            let flavour = forgejo.then(|| "Forgejo".to_string());
            let found = user(text(&json, "login"), text(&json, "id"), text(&json, "email"), ApiAccess::Full, flavour);
            Ok(pictured(found, kind, address, &json, "/avatar_url"))
        }
        HostKind::AzureDevops => {
            let answer = client.get(&format!("{base}/_apis/connectionData"), auth)?;
            // A sign-in page instead of an answer: the sign-in was refused.
            let json = answer.json().map_err(|_| HostError::Unauthorized)?;
            let me = json.get("authenticatedUser").ok_or(HostError::Unauthorized)?;
            let name = text(me, "providerDisplayName").filter(|n| !n.eq_ignore_ascii_case("anonymous"));
            let mail = me.pointer("/properties/Account/$value").and_then(Value::as_str).map(str::to_string);
            let id = text(me, "id");
            if name.is_none() || id.is_none() {
                return Err(HostError::Unauthorized);
            }
            Ok(user(mail.clone().or(name), id, mail, ApiAccess::Full, None))
        }
        HostKind::Ssh | HostKind::Https => Err(HostError::Invalid),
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
            Ok((user(text(&json, "username"), text(&json, "id"), mail, api, None), Some(json)))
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
            Ok((user(login, Some(id), None, api, None), profile))
        }
        Err(e) => Err(e),
    }
}

/// The no-reply address of a Gitea or Forgejo account, when the host's own address has that
/// form.
pub fn gitea_no_reply(found: &HostUser, host: &str) -> Option<String> {
    let host = host.split(':').next().unwrap_or(host);
    let expected = format!("{}@noreply.{host}", found.login.to_ascii_lowercase());
    found.email.as_ref().filter(|e| e.eq_ignore_ascii_case(&expected)).cloned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_kind_has_its_base() {
        for (kind, address, base) in [
            (HostKind::Github, "github.com", Some("https://api.github.com")),
            (HostKind::Github, "code.example.com", Some("https://code.example.com/api/v3")),
            (HostKind::Gitlab, "git.example.com:8443", Some("https://git.example.com:8443/api/v4")),
            (HostKind::Bitbucket, "bitbucket.org", Some("https://api.bitbucket.org/2.0")),
            (HostKind::Gitea, "codeberg.org", Some("https://codeberg.org/api/v1")),
            (HostKind::AzureDevops, "dev.azure.com/acme", Some("https://dev.azure.com/acme")),
            (HostKind::AzureDevops, "dev.azure.com", None),
            (HostKind::Ssh, "h", None),
        ] {
            assert_eq!(api_base(kind, address).as_deref(), base, "{kind:?} {address}");
        }
        let found = HostUser {
            login: "Sam".into(),
            id: None,
            email: Some("sam@noreply.codeberg.org".into()),
            api: ApiAccess::Full,
            flavour: None,
            avatar: None,
        };
        assert_eq!(gitea_no_reply(&found, "codeberg.org").as_deref(), Some("sam@noreply.codeberg.org"));
        assert_eq!(gitea_no_reply(&found, "other.org"), None);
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
        assert_eq!(picture_of(HostKind::Gitea, "codeberg.org", None), None);
    }
}
