//! The pictures of commits' authors in the graph, from the connected host of the remote a
//! repository's pull requests are listed from, through the sign-in its Git profile has there
//! ([`GitIdentities::api`]). Without a connected host there is no request: the graph keeps the
//! authors' letters. The webview asks for the authors of the rows it draws.
//!
//! The host is asked about each author's newest commit on the remote (a commit only here, as on a
//! branch not pushed yet, it does not know); an author with none there, about the commit drawn.
//! What a host said is kept under the data root's `avatars\`, named by a hash of the host and the
//! address: a picture a week, an author the host has none of a day. What it could not tell (a
//! commit it does not have yet, a host out of reach) is not kept, and is asked again.
//!
//! [`GitIdentities::api`]: crate::git_profiles::GitIdentities::api

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, SystemTime};

use base64::Engine as _;
use monolith_core::GitHost;
use monolith_git::graph::REMOTE_AUTHORS_DEPTH;
use monolith_hosts::avatars::{self, Ask, Found, MOST};
use monolith_hosts::pulls::{self, Repo};
use monolith_hosts::{Client, HostError};
use sha2::{Digest, Sha256};
use tauri::State;

use super::blocking;
use super::prs::sources;
use super::registry::{GitView, Opened};
use super::views::{AvatarAsk, AvatarFace};
use crate::git_profiles::hosts::HostApi;
use crate::runtime::{CommandError, Runtime};

/// A picture is asked for again after this long.
const PICTURE_FOR: Duration = Duration::from_secs(7 * 24 * 3600);
/// An author the host had no picture of is asked about again after this long.
const NOBODY_FOR: Duration = Duration::from_secs(24 * 3600);
/// Pictures read at once.
const READERS: usize = 6;

/// What is known of an author's picture.
#[derive(Debug, PartialEq, Eq)]
enum Kept {
    Picture(Vec<u8>),
    Nobody,
}

/// The name of an author's files: the host and the address, hashed.
fn key(address: &str, email: &str) -> String {
    let text = format!("{}\n{}", address.to_ascii_lowercase(), email.trim().to_ascii_lowercase());
    Sha256::digest(text.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

/// The file was written less than `lasts` ago (or, by a clock set back since, after `now`).
fn fresh(path: &Path, lasts: Duration, now: SystemTime) -> bool {
    let modified = std::fs::metadata(path).and_then(|m| m.modified());
    modified.is_ok_and(|at| now.duration_since(at).unwrap_or_default() < lasts)
}

/// What the folder holds of an author, while it holds.
fn kept(dir: &Path, key: &str, now: SystemTime) -> Option<Kept> {
    let picture = dir.join(format!("{key}.img"));
    if fresh(&picture, PICTURE_FOR, now)
        && let Ok(bytes) = std::fs::read(&picture)
        && avatars::image_type(&bytes).is_some()
    {
        return Some(Kept::Picture(bytes));
    }
    fresh(&dir.join(format!("{key}.none")), NOBODY_FOR, now).then_some(Kept::Nobody)
}

/// Keeps what a host said of an author, in place of what was kept.
fn keep(dir: &Path, key: &str, what: &Kept) {
    let (name, bytes, other) = match what {
        Kept::Picture(bytes) => (format!("{key}.img"), bytes.as_slice(), format!("{key}.none")),
        Kept::Nobody => (format!("{key}.none"), &[][..], format!("{key}.img")),
    };
    let written = std::fs::create_dir_all(dir).and_then(|()| std::fs::write(dir.join(name), bytes));
    if let Err(e) = written {
        tracing::debug!(error = %e, "an author's picture was not kept");
    }
    let _ = std::fs::remove_file(dir.join(other));
}

/// A picture as an address the webview shows.
fn data_url(bytes: &[u8]) -> Option<String> {
    let kind = avatars::image_type(bytes)?;
    Some(format!("data:{kind};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
}

/// The connected host, the repository there and the remote that leads to it, that the pictures of
/// a checkout's authors come from.
fn host_of(rt: &Runtime, o: &Opened) -> Option<(GitHost, Repo, String)> {
    let source = sources(rt, &o.git, &o.checkout).into_iter().next()?;
    let host = rt.git_identities.host(source.host.as_ref()?).ok()?;
    if !avatars::asked(host.kind) {
        return None;
    }
    let repo = pulls::repo_of(host.kind, &source.url.path)?;
    Some((host, repo, source.name))
}

/// The commits the host is asked about: the host has only what was pushed, so an author's newest
/// commit on the remote stands for the one drawn, which may be only here (a branch not pushed yet
/// is what the graph draws first). An author with none there keeps the one drawn.
fn pushed_asks(o: &Opened, remote: &str, asks: &[&AvatarAsk]) -> Vec<Ask> {
    let emails: Vec<String> = asks.iter().map(|a| a.email.clone()).collect();
    let pushed = o.git.remote_authors(o.dir(), remote, &emails, REMOTE_AUTHORS_DEPTH).unwrap_or_else(|e| {
        tracing::debug!(error = %e, "the remote's authors were not read");
        HashMap::new()
    });
    asks.iter()
        .map(|a| {
            let email = a.email.trim().to_string();
            let commit = pushed.get(&email.to_ascii_lowercase()).cloned().unwrap_or_else(|| a.commit.clone());
            Ask { email, commit }
        })
        .collect()
}

/// What the host says of the authors of `asks`, through the profile's sign-in there.
fn ask(rt: &Runtime, o: &Opened, host: &GitHost, repo: &Repo, asks: &[Ask]) -> Result<Vec<Found>, HostError> {
    let asked = rt.git_identities.api(&o.git, &host.id, |api| match api {
        HostApi::Https { client, auth } => avatars::pictures(client, host.kind, &host.address, repo, asks, &auth),
        HostApi::Cli { cli, host: at } => {
            avatars::pictures_with(host.kind, &host.address, repo, asks, &mut |request| {
                let body = match &request.body {
                    Some(body) => {
                        let sent = serde_json::to_vec(body).map_err(|_| HostError::Invalid)?;
                        let (took, answer) = cli.post(&at, &request.path, &sent).map_err(|_| HostError::Unreachable)?;
                        if !took {
                            return Err(HostError::Unauthorized);
                        }
                        answer
                    }
                    // A command line that fails once fails for the next author too.
                    None => cli.api(&at, &request.path).map_err(|_| HostError::Unreachable)?,
                };
                serde_json::from_slice(&body).map_err(|_| HostError::Answer)
            })
        }
    });
    // No sign-in there that may ask.
    asked.unwrap_or(Err(HostError::Unauthorized))
}

/// An author's picture, read; `None` when it could not be told.
fn read_one(client: &Client, found: &Found) -> Option<Kept> {
    match found {
        Found::Picture(url) => match client.image(url) {
            Ok(bytes) if avatars::image_type(&bytes).is_some() => Some(Kept::Picture(bytes)),
            Ok(_) | Err(HostError::NotFound | HostError::TooLarge | HostError::Redirect) => Some(Kept::Nobody),
            Err(_) => None,
        },
        Found::Nobody => Some(Kept::Nobody),
        Found::Unknown => None,
    }
}

/// The pictures of `found`, [`READERS`] at once.
fn read_all(client: &Client, found: &[Found]) -> Vec<Option<Kept>> {
    let mut out = Vec::with_capacity(found.len());
    for part in found.chunks(READERS) {
        std::thread::scope(|s| {
            let readers: Vec<_> = part.iter().map(|f| s.spawn(move || read_one(client, f))).collect();
            out.extend(readers.into_iter().map(|r| r.join().ok().flatten()));
        });
    }
    out
}

/// An address worth asking for.
fn plausible(email: &str) -> bool {
    let email = email.trim();
    email.len() <= 254 && email.contains('@') && !email.chars().any(|c| c.is_whitespace() || c.is_control())
}

/// The pictures of the authors of `asks` (each address once, [`MOST`] at most), in their order.
pub fn faces(rt: &Runtime, o: &Opened, asks: Vec<AvatarAsk>) -> Vec<AvatarFace> {
    let mut seen = HashSet::new();
    let asks: Vec<AvatarAsk> = asks
        .into_iter()
        .filter(|a| plausible(&a.email) && seen.insert(a.email.trim().to_ascii_lowercase()))
        .take(MOST)
        .collect();
    let mut faces: Vec<AvatarFace> = asks.iter().map(|a| AvatarFace { email: a.email.clone(), image: None }).collect();
    let Some((host, repo, remote)) = host_of(rt, o) else { return faces };
    let dir = crate::paths::avatars_dir(&rt.adapter.config().paths);
    let now = SystemTime::now();
    let keys: Vec<String> = asks.iter().map(|a| key(&host.address, &a.email)).collect();
    let mut missing = Vec::new();
    for (i, key) in keys.iter().enumerate() {
        match kept(&dir, key, now) {
            Some(Kept::Picture(bytes)) => faces[i].image = data_url(&bytes),
            Some(Kept::Nobody) => {}
            None => missing.push(i),
        }
    }
    if missing.is_empty() {
        return faces;
    }
    let wanted = pushed_asks(o, &remote, &missing.iter().map(|&i| &asks[i]).collect::<Vec<_>>());
    let found = match ask(rt, o, &host, &repo, &wanted) {
        Ok(found) => found,
        Err(e) => {
            tracing::info!(host = %host.id, code = e.code(), "the authors' pictures were not read");
            return faces;
        }
    };
    let Ok(client) = rt.git_identities.client(&o.git) else { return faces };
    for (&i, read) in missing.iter().zip(read_all(&client, &found)) {
        let Some(read) = read else { continue };
        if let Kept::Picture(bytes) = &read {
            faces[i].image = data_url(bytes);
        }
        keep(&dir, &keys[i], &read);
    }
    faces
}

/// The picture of a host's account (Add a remote's list of hosts, the Git profiles page), kept as
/// an author's is under its own name. `seen`: an address of it the host gave besides the one the
/// sign-in keeps (its list of repositories names its owners'); without a `client`, only what is
/// kept is told.
pub fn account(rt: &Runtime, client: Option<&Client>, host: &GitHost, seen: Option<&str>) -> Option<String> {
    account_in(&crate::paths::avatars_dir(&rt.adapter.config().paths), client, host, seen)
}

/// [`account`] with the pictures kept in `dir`.
pub fn account_in(dir: &Path, client: Option<&Client>, host: &GitHost, seen: Option<&str>) -> Option<String> {
    let login = host.username.as_deref().filter(|l| !l.is_empty())?;
    let key = key(&host.address, &format!("account:{}", login.to_ascii_lowercase()));
    match kept(dir, &key, SystemTime::now()) {
        Some(Kept::Picture(bytes)) => return data_url(&bytes),
        Some(Kept::Nobody) => return None,
        None => {}
    }
    let client = client?;
    let url = host.avatar.as_deref().or(seen).filter(|u| avatars::on_host(u, host.kind, &host.address))?;
    let read = read_one(client, &Found::Picture(url.to_string()))?;
    keep(dir, &key, &read);
    match read {
        Kept::Picture(bytes) => data_url(&bytes),
        Kept::Nobody => None,
    }
}

/// The pictures of commits' authors from the repository's connected host; none without one.
#[tauri::command]
#[specta::specta]
pub async fn git_avatars(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    repo: String,
    asks: Vec<AvatarAsk>,
) -> Result<Vec<AvatarFace>, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || {
        let o = view.open(&rt, &repo)?;
        Ok(faces(&rt, &o, asks))
    })
    .await
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    const GIF: &[u8] = b"GIF89a\x01\x00\x01\x00picture";

    #[test]
    fn what_a_host_said_is_kept_a_while_by_a_hash() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("avatars");
        let now = SystemTime::now();
        let sam = key("github.com", "Sam@Home.example ");
        assert_eq!(sam, key("GitHub.com", "sam@home.example"));
        assert_ne!(sam, key("gitlab.com", "sam@home.example"));
        assert_eq!((sam.len(), sam.contains("home")), (64, false));
        assert_eq!(kept(&dir, &sam, now), None);

        keep(&dir, &sam, &Kept::Picture(GIF.to_vec()));
        assert_eq!(kept(&dir, &sam, now), Some(Kept::Picture(GIF.to_vec())));
        assert_eq!(data_url(GIF).unwrap(), "data:image/gif;base64,R0lGODlhAQABAHBpY3R1cmU=");
        // A week on, it is asked for again.
        assert_eq!(kept(&dir, &sam, now + PICTURE_FOR + Duration::from_secs(1)), None);

        // Nobody, in its place; a day on, asked about again.
        keep(&dir, &sam, &Kept::Nobody);
        assert!(!dir.join(format!("{sam}.img")).exists());
        assert_eq!(kept(&dir, &sam, now), Some(Kept::Nobody));
        assert_eq!(kept(&dir, &sam, now + NOBODY_FOR + Duration::from_secs(1)), None);

        // What is not a picture any more is not shown.
        std::fs::write(dir.join(format!("{sam}.img")), b"<svg/>").unwrap();
        std::fs::remove_file(dir.join(format!("{sam}.none"))).unwrap();
        assert_eq!(kept(&dir, &sam, now), None);
    }

    #[test]
    fn without_a_connected_host_nothing_is_asked_or_kept() {
        let Some(f) = crate::git::tests::fixture() else { return };
        f.write(
            "a.txt", "a
",
        );
        let commit = f.commit(&f.repo, "first");
        f.git(&f.repo, &["remote", "add", "origin", "https://github.com/sreed/atlas.git"]);
        let id = f.root_id();
        let o = f.open(&id).unwrap();
        let ask = |email: &str| AvatarAsk { email: email.into(), commit: commit.clone() };
        let found = faces(&f.rt, &o, vec![ask("sam@home.example"), ask("Sam@Home.example"), ask("nobody")]);
        assert_eq!(found, [AvatarFace { email: "sam@home.example".into(), image: None }]);
        assert!(!crate::paths::avatars_dir(&f.rt.adapter.config().paths).exists());
    }

    #[test]
    fn only_addresses_are_asked_about() {
        for (email, ok) in [("sam@home.example", true), ("sam", false), ("sam @home.example", false), ("", false)] {
            assert_eq!(plausible(email), ok, "{email:?}");
        }
        assert!(!plausible(&format!("{}@x.example", "a".repeat(260))));
    }
}
