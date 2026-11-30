//! Git profiles, their hosts, and the profile of each repository
//! (`0006_git_profiles.sql`). No password and no token
//! is stored.

use monolith_core::{
    AssignmentState, GitAssignment, GitHost, GitHostId, GitProfile, GitProfileId, HostKind, Timestamp,
};
use rusqlite::{Connection, OptionalExtension, Row, params};

use crate::codec::{enum_from_text, enum_text};
use crate::{Result, Store, StoreError};

/// The profile of a repository.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GitRepoRow {
    /// The path key of the common git folder.
    pub key: String,
    /// `None`: the profile was removed and its settings could not be taken out.
    pub profile_id: Option<GitProfileId>,
    pub state: AssignmentState,
    pub updated_at: Timestamp,
    pub data: GitAssignment,
}

/// A label without its case: two profiles never share one.
fn label_key(label: &str) -> String {
    label.to_lowercase()
}

const REPO_COLUMNS: &str = "repo_key, profile_id, state, updated_at, data";

type Raw = (String, Option<String>, String, i64, String);

fn raw(row: &Row<'_>) -> rusqlite::Result<Raw> {
    Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?))
}

fn repo((key, profile_id, state, updated_at, data): Raw) -> Result<GitRepoRow> {
    let state =
        AssignmentState::parse(&state).ok_or_else(|| StoreError::Invalid(format!("repository state {state:?}")))?;
    Ok(GitRepoRow {
        key,
        profile_id: profile_id.map(GitProfileId),
        state,
        updated_at: Timestamp(updated_at),
        data: serde_json::from_str(&data)?,
    })
}

fn repos(conn: &Connection, rest: &str, args: &[&dyn rusqlite::ToSql]) -> Result<Vec<GitRepoRow>> {
    let mut stmt = conn.prepare_cached(&format!("SELECT {REPO_COLUMNS} FROM git_repos {rest} ORDER BY repo_key"))?;
    let rows = stmt.query_map(args, raw)?.collect::<rusqlite::Result<Vec<_>>>()?;
    rows.into_iter().map(repo).collect()
}

impl Store {
    /// The profiles, in the order the user sees them.
    pub fn git_profiles(&self) -> Result<Vec<GitProfile>> {
        let conn = self.lock();
        let mut stmt = conn.prepare_cached("SELECT data FROM git_profiles ORDER BY position, created_at, id")?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
        rows.map(|data| Ok(serde_json::from_str(&data?)?)).collect()
    }

    /// Inserts or replaces a profile. Its id names a folder; its label is no other profile's.
    pub fn upsert_git_profile(&self, p: &GitProfile) -> Result<()> {
        if !p.id.is_valid() {
            return Err(StoreError::Invalid(format!("git profile id {:?}", p.id.as_str())));
        }
        self.lock().execute(
            "INSERT INTO git_profiles (id, label, label_key, position, created_at, data)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT (id) DO UPDATE SET label = excluded.label, label_key = excluded.label_key,
                 position = excluded.position, created_at = excluded.created_at, data = excluded.data",
            params![p.id.as_str(), p.label, label_key(&p.label), p.position, p.created_at.0, serde_json::to_string(p)?],
        )?;
        Ok(())
    }

    /// Removes a profile with its hosts and the repositories only seen with it; those it was
    /// written into keep their row, without a profile. Idempotent.
    pub fn delete_git_profile(&self, id: &GitProfileId) -> Result<()> {
        self.write(|conn| {
            conn.execute(
                "DELETE FROM git_repos WHERE profile_id = ?1 AND state = ?2",
                params![id.as_str(), AssignmentState::Seen.as_str()],
            )?;
            conn.execute("DELETE FROM git_profiles WHERE id = ?1", [id.as_str()])?;
            Ok(())
        })
    }

    /// Every host of every profile, by profile and then in the order the user sees them. A row of
    /// a kind this build does not know (an integration an earlier one had) is passed over and
    /// stays as it is.
    pub fn git_hosts(&self) -> Result<Vec<GitHost>> {
        let conn = self.lock();
        let mut stmt = conn.prepare_cached("SELECT kind, data FROM git_hosts ORDER BY profile_id, position, id")?;
        let rows = stmt.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))?;
        let mut hosts = Vec::new();
        for row in rows {
            let (kind, data) = row?;
            if enum_from_text::<HostKind>(&kind).is_ok() {
                hosts.push(serde_json::from_str(&data)?);
            }
        }
        Ok(hosts)
    }

    /// Inserts or replaces a host. Its profile exists; a profile has an address of a kind once.
    pub fn upsert_git_host(&self, h: &GitHost) -> Result<()> {
        self.lock().execute(
            "INSERT INTO git_hosts (id, profile_id, kind, address, position, data) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT (id) DO UPDATE SET profile_id = excluded.profile_id, kind = excluded.kind,
                 address = excluded.address, position = excluded.position, data = excluded.data",
            params![
                h.id.as_str(),
                h.profile_id.as_str(),
                enum_text(&h.kind)?,
                h.address,
                h.position,
                serde_json::to_string(h)?
            ],
        )?;
        Ok(())
    }

    /// Changes a host as it is now, in one transaction: what another writer kept meanwhile is
    /// what `f` sees and keeps. The host as changed; `None` when it is not there (any more).
    /// The id, the profile, the kind and the address stay what they are.
    pub fn update_git_host(&self, id: &GitHostId, f: impl FnOnce(&mut GitHost)) -> Result<Option<GitHost>> {
        self.write(|conn| {
            let data: Option<String> = conn
                .query_row("SELECT data FROM git_hosts WHERE id = ?1", [id.as_str()], |row| row.get(0))
                .optional()?;
            let Some(data) = data else { return Ok(None) };
            let mut host: GitHost = serde_json::from_str(&data)?;
            let (id, profile, kind, address) =
                (host.id.clone(), host.profile_id.clone(), host.kind, host.address.clone());
            f(&mut host);
            (host.id, host.profile_id, host.kind, host.address) = (id, profile, kind, address);
            conn.execute(
                "UPDATE git_hosts SET position = ?2, data = ?3 WHERE id = ?1",
                params![host.id.as_str(), host.position, serde_json::to_string(&host)?],
            )?;
            Ok(Some(host))
        })
    }

    /// Idempotent.
    pub fn delete_git_host(&self, id: &GitHostId) -> Result<()> {
        self.lock().execute("DELETE FROM git_hosts WHERE id = ?1", [id.as_str()])?;
        Ok(())
    }

    /// The profile of the repository with this key.
    pub fn git_repo(&self, key: &str) -> Result<Option<GitRepoRow>> {
        let conn = self.lock();
        let row = conn
            .query_row(&format!("SELECT {REPO_COLUMNS} FROM git_repos WHERE repo_key = ?1"), [key], raw)
            .optional()?;
        row.map(repo).transpose()
    }

    /// Every repository something is kept for.
    pub fn git_repo_rows(&self) -> Result<Vec<GitRepoRow>> {
        repos(&self.lock(), "", &[])
    }

    /// The repositories of a profile, also those only seen with it.
    pub fn git_repos_of(&self, profile: &GitProfileId) -> Result<Vec<GitRepoRow>> {
        repos(&self.lock(), "WHERE profile_id = ?1", &[&profile.as_str()])
    }

    pub fn upsert_git_repo(&self, r: &GitRepoRow) -> Result<()> {
        if r.key.is_empty() {
            return Err(StoreError::Invalid("empty git repository key".into()));
        }
        self.lock().execute(
            "INSERT INTO git_repos (repo_key, profile_id, state, updated_at, data) VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT (repo_key) DO UPDATE SET profile_id = excluded.profile_id, state = excluded.state,
                 updated_at = excluded.updated_at, data = excluded.data",
            params![
                r.key,
                r.profile_id.as_ref().map(GitProfileId::as_str),
                r.state.as_str(),
                r.updated_at.0,
                serde_json::to_string(&r.data)?
            ],
        )?;
        Ok(())
    }

    /// Idempotent.
    pub fn delete_git_repo(&self, key: &str) -> Result<()> {
        self.lock().execute("DELETE FROM git_repos WHERE repo_key = ?1", [key])?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use monolith_core::{
        ApiAccess, AssignmentSource, HostState, KeyLines, KeyValues, SignInMethod, Signing, SigningFormat, SigningKey,
        Written,
    };

    type TestResult = std::result::Result<(), Box<dyn std::error::Error>>;

    fn profile(id: &str, label: &str, position: u32) -> GitProfile {
        GitProfile {
            id: GitProfileId::new(id),
            label: label.into(),
            color: "#8457c9".into(),
            author_name: "Sam".into(),
            author_email: "sam@example.com".into(),
            signing: Signing {
                on: true,
                key: Some(SigningKey { format: SigningFormat::Ssh, value: "~/.ssh/id.pub".into(), label: "id".into() }),
            },
            machine: false,
            position,
            created_at: Timestamp(5),
            picture: monolith_core::ProfilePicture::Auto,
        }
    }

    fn host(id: &str, profile: &str, address: &str, position: u32) -> GitHost {
        GitHost {
            id: GitHostId::new(id),
            profile_id: GitProfileId::new(profile),
            kind: HostKind::Github,
            address: address.into(),
            method: SignInMethod::CredentialManager,
            machine_sign_in: true,
            username: Some("sam".into()),
            user_id: None,
            credential_user: Some("sam".into()),
            commit_email: None,
            account_email: None,
            avatar: None,
            ssh: None,
            api: ApiAccess::Unknown,
            state: HostState::Connected,
            checked_at: Some(Timestamp(9)),
            position,
        }
    }

    fn row(key: &str, profile: Option<&str>, state: AssignmentState) -> GitRepoRow {
        GitRepoRow {
            key: key.into(),
            profile_id: profile.map(GitProfileId::new),
            state,
            updated_at: Timestamp(7),
            data: GitAssignment {
                common_dir: r"C:\src\atlas\.git".into(),
                top_level: r"C:\src\atlas".into(),
                source: AssignmentSource::User,
                written: Written {
                    applied: vec![KeyValues::one("user.name", "Sam")],
                    previous: vec![KeyValues::one("user.name", "Jos\u{fffd}")],
                    lines: vec![KeyLines {
                        key: "user.name".into(),
                        old: b"\tname = Jos\xe9\n".to_vec(),
                        new: b"\tname = Sam\n".to_vec(),
                    }],
                },
                next: None,
                problem: Some("configLocked".into()),
            },
        }
    }

    #[test]
    fn profiles_keep_their_order_and_labels_stay_apart() -> TestResult {
        let store = Store::open_in_memory()?;
        assert!(store.git_profiles()?.is_empty());
        let (a, mut b) = (profile("a", "Work", 1), profile("b", "Personal", 0));
        store.upsert_git_profile(&a)?;
        store.upsert_git_profile(&b)?;
        assert_eq!(store.git_profiles()?, vec![b.clone(), a.clone()]);
        // The same label in another case is the same.
        assert!(store.upsert_git_profile(&profile("c", "WORK", 2)).is_err());
        b.label = "work".into();
        assert!(store.upsert_git_profile(&b).is_err());
        b.label = "Home".into();
        b.position = 5;
        store.upsert_git_profile(&b)?;
        assert_eq!(store.git_profiles()?, vec![a, b]);
        assert!(matches!(store.upsert_git_profile(&profile("../x", "X", 0)), Err(StoreError::Invalid(_))));
        Ok(())
    }

    #[test]
    fn hosts_belong_to_a_profile_and_go_with_it() -> TestResult {
        let store = Store::open_in_memory()?;
        assert!(store.upsert_git_host(&host("h1", "a", "github.com", 0)).is_err(), "no such profile");
        store.upsert_git_profile(&profile("a", "Work", 0))?;
        store.upsert_git_profile(&profile("b", "Home", 1))?;
        let (one, two) = (host("h1", "a", "github.com", 1), host("h2", "a", "github.example.com", 0));
        store.upsert_git_host(&one)?;
        store.upsert_git_host(&two)?;
        store.upsert_git_host(&host("h3", "b", "github.com", 0))?;
        assert!(store.upsert_git_host(&host("h4", "a", "github.com", 2)).is_err(), "connected already");
        let of_a: Vec<GitHost> =
            store.git_hosts()?.into_iter().filter(|h| h.profile_id == GitProfileId::new("a")).collect();
        assert_eq!(of_a, vec![two, one.clone()]);
        // A change made on the host as it is now keeps what is not changed, and the row's place.
        let changed = store.update_git_host(&one.id, |h| {
            h.state = HostState::SignedOut;
            h.address = "elsewhere.example.com".into();
        })?;
        let changed = changed.ok_or("the host is there")?;
        assert_eq!((changed.state, changed.address.as_str()), (HostState::SignedOut, "github.com"));
        assert!(store.git_hosts()?.contains(&changed));
        assert_eq!(store.update_git_host(&GitHostId::new("none"), |h| h.state = HostState::Connected)?, None);
        store.delete_git_host(&one.id)?;
        store.delete_git_host(&one.id)?;
        assert_eq!(store.git_hosts()?.len(), 2);
        store.delete_git_profile(&GitProfileId::new("a"))?;
        assert_eq!(store.git_hosts()?.iter().map(|h| h.id.as_str()).collect::<Vec<_>>(), ["h3"]);
        Ok(())
    }

    #[test]
    fn a_host_of_a_kind_no_longer_known_is_passed_over() -> TestResult {
        let store = Store::open_in_memory()?;
        store.upsert_git_profile(&profile("a", "Work", 0))?;
        let kept = host("h1", "a", "github.com", 1);
        store.upsert_git_host(&kept)?;
        // A row an earlier build kept for an integration it had.
        let mut gone = serde_json::to_value(host("h2", "a", "codeberg.org", 0))?;
        gone["kind"] = serde_json::json!("gitea");
        gone["flavour"] = serde_json::json!("Forgejo");
        store.lock().execute(
            "INSERT INTO git_hosts (id, profile_id, kind, address, position, data) VALUES ('h2', 'a', 'gitea', ?1, 0, ?2)",
            params!["codeberg.org", gone.to_string()],
        )?;
        assert_eq!(store.git_hosts()?, vec![kept]);
        // Its profile goes with it all the same.
        store.delete_git_profile(&GitProfileId::new("a"))?;
        let left: i64 = store.lock().query_row("SELECT count(*) FROM git_hosts", [], |r| r.get(0))?;
        assert_eq!(left, 0);
        Ok(())
    }

    #[test]
    fn a_removed_profile_leaves_the_repositories_it_was_written_into() -> TestResult {
        let store = Store::open_in_memory()?;
        store.upsert_git_profile(&profile("a", "Work", 0))?;
        assert!(store.upsert_git_repo(&row("k0", Some("gone"), AssignmentState::Seen)).is_err(), "no such profile");
        let applied = row("k1", Some("a"), AssignmentState::Applied);
        store.upsert_git_repo(&applied)?;
        store.upsert_git_repo(&row("k2", Some("a"), AssignmentState::Seen))?;
        // Git's own settings, which the user chose.
        let own = row("k3", None, AssignmentState::Own);
        store.upsert_git_repo(&own)?;
        assert_eq!(store.git_repo("k1")?, Some(applied.clone()));
        assert_eq!(store.git_repos_of(&GitProfileId::new("a"))?.len(), 2);
        store.delete_git_profile(&GitProfileId::new("a"))?;
        store.delete_git_profile(&GitProfileId::new("a"))?;
        assert_eq!(store.git_repo("k2")?, None, "only seen");
        assert_eq!(store.git_repo("k1")?, Some(GitRepoRow { profile_id: None, ..applied }));
        assert_eq!(store.git_repo("k3")?, Some(own));
        assert_eq!(store.git_repo_rows()?.len(), 2);
        store.delete_git_repo("k3")?;
        store.delete_git_repo("k1")?;
        store.delete_git_repo("k1")?;
        assert!(store.git_repo_rows()?.is_empty());
        assert!(matches!(store.upsert_git_repo(&row("", None, AssignmentState::Seen)), Err(StoreError::Invalid(_))));
        Ok(())
    }
}
