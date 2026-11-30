//! Git profiles against temporary repositories with an isolated configuration.

#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use monolith_core::{
    ApiAccess, AssignmentSource, AssignmentState, GitHost, GitHostId, GitProfile, GitProfileId, HostKind, HostState,
    IdentityChoice, IdentityDrift, IdentitySource, RepoIdentity, SignInMethod, Signing, SigningFormat, Timestamp,
    ToolEnv, ToolEnvChange,
};
use monolith_git::commit::NewCommit;
use monolith_git::identity::branch_of;
use monolith_git::{FailureCode, GitError, IdentityRefusal, ProcessIdentities, ProcessIdentity, ProcessUse, WriteRun};
use monolith_store::path_key;

use super::profiles::{GitProfilePatch, GitProfileView};
use super::repos::IdentityChanged;
use super::{GitIdentities, IMPORTED};
use crate::git::registry::Opened;
use crate::git::state::{Class, Op};
use crate::git::tests::{Fixture, code, fixture, fixture_with, named, row, snapshot};
use crate::git::views::RepoKind;
use crate::runtime::CommandError;
use crate::store::StoreHandle;

/// The profile's id, and it exists.
fn add(f: &Fixture, id: &str, email: &str, machine: bool) -> GitProfileId {
    let db = f.rt.store.database().unwrap();
    let position = u32::try_from(db.git_profiles().unwrap().len()).unwrap();
    let profile = GitProfile {
        id: GitProfileId::new(id),
        label: id.to_uppercase(),
        color: "#8457c9".into(),
        author_name: format!("Sam {id}"),
        author_email: email.into(),
        signing: Signing::default(),
        machine,
        position,
        created_at: Timestamp(1),
        picture: monolith_core::ProfilePicture::Auto,
    };
    db.upsert_git_profile(&profile).unwrap();
    profile.id
}

fn host(id: &GitProfileId, kind: HostKind, address: &str, method: SignInMethod) -> GitHost {
    GitHost {
        id: GitHostId::new(format!("{id}-{address}")),
        profile_id: id.clone(),
        kind,
        address: address.into(),
        method,
        machine_sign_in: false,
        username: Some("sam".into()),
        user_id: Some("42".into()),
        credential_user: Some("sam".into()),
        commit_email: None,
        account_email: None,
        avatar: None,
        ssh: None,
        api: ApiAccess::Unknown,
        state: HostState::Connected,
        checked_at: None,
        position: 0,
    }
}

impl Fixture {
    fn ids(&self) -> &Arc<GitIdentities> {
        &self.rt.git_identities
    }

    fn connect(&self, id: &GitProfileId, kind: HostKind, address: &str) -> GitHost {
        let h = host(id, kind, address, SignInMethod::CredentialManager);
        self.rt.store.database().unwrap().upsert_git_host(&h).unwrap();
        h
    }

    fn pick(&self, repo: &str, id: &GitProfileId) -> Result<IdentityChanged, CommandError> {
        self.ids().set(&self.rt, &self.view, repo, &IdentityChoice::Profile(id.clone()))
    }

    fn own(&self, repo: &str) -> Result<IdentityChanged, CommandError> {
        self.ids().set(&self.rt, &self.view, repo, &IdentityChoice::Own)
    }

    fn who(&self, repo: &str) -> RepoIdentity {
        self.ids().of(&self.open(repo).unwrap())
    }

    fn config(&self, dir: &Path) -> Vec<u8> {
        std::fs::read(dir.join(".git").join("config")).unwrap()
    }

    /// The local keys git lists, without those every repository has.
    fn local(&self, dir: &Path) -> Vec<String> {
        let listed = self.git(dir, &["config", "--local", "--list"]);
        let usual = ["core.", "extensions.", "remote.", "branch.", "submodule."];
        listed.lines().filter(|l| !usual.iter().any(|u| l.starts_with(u))).map(str::to_string).collect()
    }

    fn row_of(&self, dir: &Path) -> Option<monolith_store::GitRepoRow> {
        let git = self.rt.git.git(&self.rt).unwrap();
        let key = path_key(&git.checkout(dir).unwrap().roots.common_dir);
        self.rt.store.database().unwrap().git_repo(&key).unwrap()
    }

    /// The last commit's author and committer.
    fn last(&self, dir: &Path) -> String {
        self.git(dir, &["log", "-1", "--format=%an <%ae>, %cn <%ce>"])
    }

    /// One write of the app's in the repository.
    fn app<T>(
        &self,
        repo: &str,
        use_: ProcessUse,
        run: impl FnOnce(&Opened, &WriteRun<'_>) -> Result<T, GitError>,
    ) -> Result<T, CommandError> {
        let o = self.open(repo)?;
        let op = Op { name: "test", repo, roots: &o.checkout.roots, own_locks: false };
        self.rt.git.write(&o.git, &op, use_, |r| run(&o, r))
    }

    fn app_stage(&self, repo: &str, name: &str) -> Result<(), CommandError> {
        self.write(name, name);
        self.app(repo, ProcessUse::Write, |o, r| o.git.stage(o.dir(), &[name.to_string()], r))
    }

    /// A commit by the app of what is staged.
    fn app_commit_staged(&self, repo: &str) -> Result<(), CommandError> {
        self.app(repo, ProcessUse::Commit, |o, r| {
            o.git.commit(o.dir(), &NewCommit { message: "by the app", amend: false, skip_hooks: false }, r)
        })
        .map(drop)
    }

    fn app_commit(&self, repo: &str, name: &str) -> Result<(), CommandError> {
        self.app_stage(repo, name)?;
        self.app_commit_staged(repo)
    }

    fn process(&self, dir: &Path, use_: ProcessUse) -> Result<monolith_git::ProcessIdentity, IdentityRefusal> {
        let git = self.rt.git.git(&self.rt).unwrap();
        let roots = git.checkout(dir).unwrap().roots.clone();
        self.ids().process(&git, &roots, use_)
    }

    fn update(&self, id: &GitProfileId, email: &str) -> super::profiles::ProfileSaved {
        let git = self.rt.git.git(&self.rt).unwrap();
        let patch = GitProfilePatch { author_email: Some(email.into()), ..GitProfilePatch::default() };
        self.ids().update(Some(&git), &self.view, id, &patch).unwrap()
    }

    fn listed(&self, id: &GitProfileId) -> GitProfileView {
        let list = self.ids().list(None, &self.view.ws);
        list.profiles.into_iter().find(|p| p.profile.id == *id).unwrap()
    }

    /// A second repository in the project's folder.
    fn nested(&self, name: &str) -> PathBuf {
        let dir = self.repo.join("libs").join(name);
        self.init(&dir);
        dir
    }
}

#[test]
fn a_pick_writes_the_profiles_keys_and_gits_own_settings_gives_the_file_back() {
    let Some(f) = fixture() else { return };
    let file = f.repo.join(".git").join("config");
    let mut text = std::fs::read_to_string(&file).unwrap();
    text.push_str("# mine\n[user]\n  email=mine@example.invalid # at home\n[alias]\n\tst = status\n");
    std::fs::write(&file, &text).unwrap();
    let before = f.config(&f.repo);
    let id = f.root_id();
    let work = add(&f, "work", "sam@work.example", false);
    let was = f.who(&id);
    assert_eq!((was.source, was.email.as_str()), (IdentitySource::Own, "mine@example.invalid"));
    assert_eq!(f.config(&f.repo), before, "looking writes nothing");

    let changed = f.pick(&id, &work).unwrap();
    assert_eq!(changed.identity.profile_id.as_ref(), Some(&work));
    assert_eq!((changed.identity.source, changed.identity.drift), (IdentitySource::Assigned, None));
    assert_eq!((changed.identity.name.as_str(), changed.identity.email.as_str()), ("Sam work", "sam@work.example"));
    let mut local = f.local(&f.repo);
    local.sort();
    assert_eq!(local, ["alias.st=status", "commit.gpgsign=false", "user.email=sam@work.example", "user.name=Sam work"]);
    let kept = f.row_of(&f.repo).unwrap();
    assert_eq!((kept.state, kept.data.source), (AssignmentState::Applied, AssignmentSource::User));
    assert_eq!(f.listed(&work).used_by, 1);

    // The app's commit, and one by git that the app did not start.
    f.app_commit(&id, "a.txt").unwrap();
    let sam = "Sam work <sam@work.example>, Sam work <sam@work.example>";
    assert_eq!(f.last(&f.repo), sam);
    f.write("b.txt", "b");
    f.commit(&f.repo, "by hand");
    assert_eq!(f.last(&f.repo), sam);

    // Another profile, and back.
    let home = add(&f, "home", "sam@home.example", false);
    f.pick(&id, &home).unwrap();
    assert_eq!(f.who(&id).email, "sam@home.example");
    let back = f.own(&id).unwrap();
    assert!(back.kept.is_empty());
    assert_eq!((back.identity.source, back.identity.email.as_str()), (IdentitySource::Own, "mine@example.invalid"));
    assert_eq!(f.config(&f.repo), before);
    let chosen = f.row_of(&f.repo).unwrap();
    assert_eq!(
        (chosen.state, chosen.profile_id, chosen.data.written),
        (AssignmentState::Own, None, Default::default())
    );
    assert!(std::fs::read_dir(f.rt.adapter.config().paths.git()).unwrap().flatten().all(|e| e.path().is_dir()));
    // Once more is no error.
    f.own(&id).unwrap();
    let no = f.ids().set(&f.rt, &f.view, &id, &IdentityChoice::Profile(GitProfileId::new("nobody")));
    assert!(no.is_err());
}

#[test]
fn worktrees_and_submodules_follow() {
    let Some(f) = fixture() else { return };
    let work = add(&f, "work", "sam@work.example", false);
    let linked = f.tmp.path().join("linked");
    f.git(&f.repo, &["worktree", "add", "-q", "-b", "side", &linked.display().to_string()]);
    let lib = f.tmp.path().join("lib");
    f.init(&lib);
    for name in ["one", "two", "three"] {
        let path = format!("vendor/{name}");
        f.git(
            &f.repo,
            &["-c", "protocol.file.allow=always", "submodule", "add", "-q", &lib.display().to_string(), &path],
        );
    }
    let sub = |name: &str| f.repo.join("vendor").join(name);
    let config = |name: &str| f.repo.join(".git").join("modules").join("vendor").join(name).join("config");
    // One has an address of its own, one a profile of its own.
    f.git(&sub("two"), &["config", "user.email", "two@example.invalid"]);
    f.commit(&f.repo, "submodules");
    let list = f.list();
    let (root, side) = (row(&list, RepoKind::Root).id, row(&list, RepoKind::Worktree).id);
    let other = add(&f, "other", "sam@other.example", false);
    f.pick(&named(&list, "three").id, &other).unwrap();
    let before = std::fs::read(config("one")).unwrap();

    let changed = f.pick(&root, &work).unwrap();
    let mut also = changed.also.clone();
    also.sort();
    let mut expected = vec![side.clone(), named(&list, "one").id];
    expected.sort();
    assert_eq!(also, expected);
    assert_eq!(f.who(&side).profile_id.as_ref(), Some(&work), "one row and one write for both worktrees");
    assert_eq!((f.who(&side).source, f.who(&side).drift), (IdentitySource::Assigned, None));
    assert_eq!(f.git(&linked, &["config", "user.email"]), "sam@work.example");
    let one = f.who(&named(&list, "one").id);
    assert_eq!((one.source, one.profile_id.as_ref(), one.drift), (IdentitySource::Inherited, Some(&work), None));
    assert_eq!(f.git(&sub("one"), &["config", "user.email"]), "sam@work.example");
    assert_eq!(f.git(&sub("two"), &["config", "user.email"]), "two@example.invalid");
    assert_eq!(f.who(&named(&list, "three").id).profile_id.as_ref(), Some(&other));
    // The lists of this run say so without a new look.
    let known = f.view.known(&f.project.id).unwrap();
    let shown = |name: &str| known.repos.iter().find(|r| r.name == name).unwrap().identity.clone().unwrap();
    assert!(shown("one").profile_id.is_none(), "until it is told");
    f.view.identity_changed(&f.rt, &super::Touched::All);
    let known = f.view.known(&f.project.id).unwrap();
    let one = known.repos.iter().find(|r| r.name == "one").unwrap();
    assert_eq!(one.identity.as_ref().unwrap().profile_id.as_ref(), Some(&work));

    // Another profile of the superproject goes on into it; a pick there makes it independent.
    f.pick(&root, &other).unwrap();
    assert_eq!(f.who(&named(&list, "one").id).profile_id.as_ref(), Some(&other));
    let back = f.own(&root).unwrap();
    assert!(back.also.contains(&named(&list, "one").id));
    assert_eq!(std::fs::read(config("one")).unwrap(), before);
    f.pick(&root, &work).unwrap();
    f.pick(&named(&list, "one").id, &other).unwrap();
    f.own(&root).unwrap();
    assert_eq!(f.who(&named(&list, "one").id).source, IdentitySource::Assigned);
}

#[test]
fn the_app_commits_as_the_profile_whatever_the_repository_and_the_block_say() {
    let block = [("GIT_AUTHOR_EMAIL", "env@example.invalid"), ("GIT_COMMITTER_NAME", "Env")];
    let Some(f) = fixture_with(&block, StoreHandle::sqlite_in_memory().unwrap()) else { return };
    let id = f.root_id();
    let work = add(&f, "work", "sam@work.example", false);
    f.pick(&id, &work).unwrap();
    // An agent changes the settings afterwards.
    let mark = f.tmp.path().join("ran");
    let planted = format!("!touch '{}'", mark.display().to_string().replace('\\', "/"));
    for (key, value) in [
        ("user.email", "agent@example.invalid"),
        ("author.name", "Agent"),
        ("commit.gpgsign", "true"),
        ("gpg.program", &planted),
        ("core.sshCommand", &planted),
        ("credential.helper", &planted),
    ] {
        f.git(&f.repo, &["config", key, value]);
    }
    let who = f.who(&id);
    assert_eq!(who.drift, Some(IdentityDrift::Changed));
    assert_eq!(who.drift_detail.as_deref(), Some("user.email"));
    assert_eq!((who.email.as_str(), who.signing), ("sam@work.example", false), "what the app uses");
    f.app_commit(&id, "a.txt").unwrap();
    assert_eq!(f.last(&f.repo), "Sam work <sam@work.example>, Sam work <sam@work.example>");
    assert!(!mark.exists());
    // What somebody changed is not written over by itself, only by the user's pick.
    assert_eq!(f.git(&f.repo, &["config", "user.email"]), "agent@example.invalid");
    f.pick(&id, &work).unwrap();
    assert_eq!(f.who(&id).drift, None);
    assert_eq!(f.git(&f.repo, &["config", "user.email"]), "sam@work.example");
    assert_eq!(f.git(&f.repo, &["config", "author.name"]), "Sam work", "it would win over the other");
    // A worktree's own settings win over the repository's.
    f.git(&f.repo, &["config", "extensions.worktreeConfig", "true"]);
    f.git(&f.repo, &["config", "--worktree", "user.email", "tree@example.invalid"]);
    assert_eq!(f.who(&id).drift, Some(IdentityDrift::Changed));
}

#[test]
fn locked_and_read_only_settings_are_an_error_and_wait() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let work = add(&f, "work", "sam@work.example", false);
    let before = f.config(&f.repo);
    let lock = f.repo.join(".git").join("config.lock");
    std::fs::write(&lock, "").unwrap();
    assert_eq!(code(f.pick(&id, &work)).as_deref(), Some("configLocked"));
    assert!(lock.exists() && f.config(&f.repo) == before);
    let who = f.who(&id);
    assert_eq!((who.profile_id.as_ref(), who.drift), (Some(&work), Some(IdentityDrift::NotWritten)));
    assert_eq!(who.drift_detail.as_deref(), Some("configLocked"));
    let waiting = f.listed(&work).pending;
    assert_eq!((waiting.len(), waiting[0].name.as_str(), waiting[0].code.as_str()), (1, "proj", "configLocked"));
    // The app does what the chip says even so.
    f.app_commit(&id, "a.txt").unwrap();
    assert_eq!(f.last(&f.repo), "Sam work <sam@work.example>, Sam work <sam@work.example>");
    std::fs::remove_file(&lock).unwrap();
    let git = f.rt.git.git(&f.rt).unwrap();
    let saved = f.ids().retry(&git, &f.view, &work).unwrap();
    assert!(saved.pending.is_empty() && saved.profile.pending.is_empty());
    assert_eq!(f.who(&id).drift, None);

    let file = f.repo.join(".git").join("config");
    let mut rights = std::fs::metadata(&file).unwrap().permissions();
    rights.set_readonly(true);
    std::fs::set_permissions(&file, rights.clone()).unwrap();
    let home = add(&f, "home", "sam@home.example", false);
    assert_eq!(code(f.pick(&id, &home)).as_deref(), Some("configReadOnly"));
    assert_eq!(code(f.own(&id)).as_deref(), Some("configReadOnly"));
    assert_eq!(f.git(&f.repo, &["config", "user.email"]), "sam@work.example");
    #[allow(clippy::permissions_set_readonly_false)]
    rights.set_readonly(false);
    std::fs::set_permissions(&file, rights).unwrap();
    // The next commit is a click, too.
    f.app_commit(&id, "b.txt").unwrap();
    assert_eq!(f.git(&f.repo, &["config", "user.email"]), "sam@home.example");
    f.own(&id).unwrap();
    assert!(f.local(&f.repo).is_empty(), "{:?}", f.local(&f.repo));
}

#[test]
fn another_operation_on_the_settings_is_waited_for_once_per_repository() {
    let Some(f) = fixture() else { return };
    let work = add(&f, "work", "sam@work.example", false);
    let linked = f.tmp.path().join("linked");
    f.git(&f.repo, &["worktree", "add", "-q", "-b", "side", &linked.display().to_string()]);
    let list = f.list();
    let side = f.open(&row(&list, RepoKind::Worktree).id).unwrap();
    let held = f.rt.git.begin(&side.checkout.roots, &[Class::Config]).unwrap();
    assert_eq!(code(f.pick(&row(&list, RepoKind::Root).id, &work)).as_deref(), Some("configLocked"));
    drop(held);
    f.pick(&row(&list, RepoKind::Root).id, &work).unwrap();
}

#[test]
fn what_the_end_of_the_app_cut_off_is_repaired_by_the_next_click() {
    let Some(f) = fixture() else { return };
    let before = f.config(&f.repo);
    let id = f.root_id();
    let work = add(&f, "work", "sam@work.example", false);
    f.pick(&id, &work).unwrap();
    let db = f.rt.store.database().unwrap();
    let applied = f.row_of(&f.repo).unwrap();
    // Written, and not kept as written.
    let mut cut = applied.clone();
    cut.state = AssignmentState::Writing;
    cut.data.next = Some(applied.data.written.clone());
    cut.data.written = monolith_core::Written::default();
    db.upsert_git_repo(&cut).unwrap();
    assert_eq!(f.who(&id).drift, None, "it is there");
    let git = f.rt.git.git(&f.rt).unwrap();
    let pending = |git: Option<&monolith_git::Git>| {
        let list = f.ids().list(git, &f.view.ws).profiles;
        let shown = list.into_iter().find(|p| p.profile.id == work).unwrap().pending;
        shown.into_iter().map(|p| p.code).collect::<Vec<_>>()
    };
    assert!(pending(Some(&git)).is_empty(), "the settings page says what the chip says");
    assert_eq!(pending(None), ["notWritten"], "without git nobody can tell");
    f.own(&id).unwrap();
    assert_eq!(f.config(&f.repo), before);
    // Kept, and not written.
    cut.data.problem = Some("configLocked".into());
    db.upsert_git_repo(&cut).unwrap();
    assert_eq!(f.who(&id).drift, Some(IdentityDrift::NotWritten));
    assert_eq!(pending(Some(&git)), ["notWritten"], "the reason of before is none now");
    f.pick(&id, &work).unwrap();
    assert_eq!(f.who(&id).drift, None);
    f.own(&id).unwrap();
    assert_eq!(f.config(&f.repo), before);
}

#[test]
fn a_pick_beside_another_write_of_the_settings_keeps_what_was_there_before() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let before = f.config(&f.repo);
    let (one, two) = (add(&f, "one", "one@x.example", false), add(&f, "two", "two@x.example", false));
    let git = f.rt.git.git(&f.rt).unwrap();
    let c = git.checkout(&f.repo).unwrap();
    let act = |id: &GitProfileId| f.ids().acts().unwrap().into_iter().find(|a| a.profile.id == *id).unwrap();
    let db = f.rt.store.database().unwrap();
    // Another pick holds the settings and keeps what it wrote only after this one began.
    let race = |id: &GitProfileId, release: bool| {
        let done = f.row_of(&f.repo).unwrap();
        db.delete_git_repo(&done.key).unwrap();
        let held = f.rt.git.begin(&c.roots, &[Class::Config]).unwrap();
        let act = act(id);
        std::thread::scope(|s| {
            let pick = s.spawn(|| f.ids().assign(&git, &c, &act, AssignmentSource::User).unwrap());
            std::thread::sleep(Duration::from_millis(150));
            db.upsert_git_repo(&done).unwrap();
            if release {
                drop(held);
                pick.join().unwrap()
            } else {
                let row = pick.join().unwrap();
                drop(held);
                row
            }
        })
    };
    f.pick(&id, &one).unwrap();
    let first = f.row_of(&f.repo).unwrap();
    let row = race(&two, true);
    assert_eq!((row.state, row.profile_id.as_ref()), (AssignmentState::Applied, Some(&two)));
    assert_eq!(row.data.written.previous, first.data.written.previous, "the values of before the first pick");
    assert_eq!(f.git(&f.repo, &["config", "user.email"]), "two@x.example");
    // It cannot write: it waits, and what is kept of the settings stays as the other left it.
    let second = f.row_of(&f.repo).unwrap();
    let row = race(&one, false);
    assert_eq!((row.state, row.data.problem.as_deref()), (AssignmentState::Pending, Some("configLocked")));
    assert_eq!((row.profile_id.as_ref(), &row.data.written), (Some(&one), &second.data.written));
    f.own(&id).unwrap();
    assert_eq!(f.config(&f.repo), before);
}

#[test]
fn what_is_taken_out_is_what_is_there_by_then() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let before = f.config(&f.repo);
    let (one, two) = (add(&f, "one", "one@x.example", false), add(&f, "two", "two@x.example", false));
    let git = f.rt.git.git(&f.rt).unwrap();
    f.pick(&id, &one).unwrap();
    let seen = f.row_of(&f.repo).unwrap();
    f.pick(&id, &two).unwrap();
    // The profile that goes has the repository no more: the other one stays, with its row.
    assert!(f.ids().release(&git, &seen, None).unwrap().is_empty());
    assert_eq!(f.row_of(&f.repo).unwrap().profile_id.as_ref(), Some(&two));
    assert_eq!(f.git(&f.repo, &["config", "user.email"]), "two@x.example");
    // Git's own settings from a copy of before anything was written: what is written by now goes.
    let mut stale = seen.clone();
    stale.data.written = Default::default();
    let own = super::assign::own_row(&git.checkout(&f.repo).unwrap().roots);
    assert!(f.ids().release(&git, &stale, Some(&own)).unwrap().is_empty());
    assert_eq!(f.config(&f.repo), before);
    assert_eq!(f.row_of(&f.repo).unwrap().state, AssignmentState::Own);
    // A profile that goes later leaves that choice as it is.
    f.ids().release(&git, &seen, None).unwrap();
    assert_eq!(f.row_of(&f.repo).unwrap().state, AssignmentState::Own);
}

#[test]
fn gits_own_settings_stay_the_users_choice() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    // Git's own e-mail here is that of a profile of its own.
    let work = add(&f, "work", "test@example.invalid", false);
    f.connect(&work, HostKind::Github, "github.com");
    f.git(&f.repo, &["remote", "add", "origin", "https://github.com/o/r"]);
    f.list();
    let was = f.who(&id);
    assert_eq!((was.source, was.profile_id.as_ref()), (IdentitySource::Matched, Some(&work)));
    assert_eq!(f.row_of(&f.repo).unwrap().state, AssignmentState::Seen);
    let before = f.config(&f.repo);
    let chosen = f.own(&id).unwrap();
    assert_eq!((chosen.identity.source, chosen.identity.profile_id), (IdentitySource::Own, None));
    assert_eq!(f.row_of(&f.repo).unwrap().state, AssignmentState::Own);
    // Neither a commit nor a fetch of the app's gives it the profile.
    f.app_commit(&id, "a.txt").unwrap();
    assert!(f.process(&f.repo, ProcessUse::Network).unwrap().profile.is_none());
    assert_eq!(f.config(&f.repo), before);
    assert!(f.last(&f.repo).starts_with("Test <test@example.invalid>"));
    f.list();
    assert_eq!((f.who(&id).source, f.row_of(&f.repo).unwrap().state), (IdentitySource::Own, AssignmentState::Own));
    assert_eq!(f.ids().for_folder(&f.repo), ToolEnvChange::default());
    assert_eq!(f.listed(&work).used_by, 0);
    // A pick is the user's choice too, and so is the way back.
    f.pick(&id, &work).unwrap();
    assert_eq!(f.who(&id).source, IdentitySource::Assigned);
    f.own(&id).unwrap();
    assert_eq!(f.config(&f.repo), before);
    assert_eq!(f.who(&id).source, IdentitySource::Own);
}

#[test]
fn a_write_needs_no_folder_git_can_read() {
    let Some(f) = fixture() else { return };
    let git = f.rt.git.git(&f.rt).unwrap();
    let work = add(&f, "work", "sam@work.example", false);
    f.pick(&f.root_id(), &work).unwrap();
    // The folder of a worktree went; git's record of it is pruned from the main checkout.
    let mut roots = git.checkout(&f.repo).unwrap().roots.clone();
    roots.top_level = f.tmp.path().join("gone");
    assert_eq!(f.ids().process(&git, &roots, ProcessUse::Write), Ok(ProcessIdentity::none()));
    for use_ in [ProcessUse::Commit, ProcessUse::Network] {
        assert!(matches!(f.ids().process(&git, &roots, use_), Err(IdentityRefusal::Unreadable { .. })), "{use_:?}");
    }
}

#[test]
fn a_git_file_that_leads_to_another_repository_is_no_submodule() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let work = add(&f, "work", "sam@work.example", false);
    // Another repository of the user's, and a folder of this one that says it is that one.
    let other = f.tmp.path().join("personal-oss");
    f.init(&other);
    let lib = f.repo.join("vendor").join("lib");
    std::fs::create_dir_all(&lib).unwrap();
    let to = other.join(".git").display().to_string().replace('\\', "/");
    std::fs::write(lib.join(".git"), format!("gitdir: {to}\n")).unwrap();
    std::fs::write(f.repo.join(".gitmodules"), "[submodule \"lib\"]\n\tpath = vendor/lib\n\turl = ../lib\n").unwrap();
    assert!(git_top_is(&f, &lib), "git takes the folder for a checkout of that repository");
    let before = f.config(&other);
    f.pick(&id, &work).unwrap();
    assert_eq!(f.config(&other), before, "nothing of the profile is written there");
    assert!(f.row_of(&other).is_none());
}

/// Git says that `dir` is the top of a checkout.
fn git_top_is(f: &Fixture, dir: &Path) -> bool {
    let top = PathBuf::from(f.git(dir, &["rev-parse", "--show-toplevel"]).trim());
    monolith_git::same_folder(&top, dir)
}

#[test]
fn an_edit_of_a_profile_does_not_change_how_a_repository_it_never_got_signs() {
    let Some(f) = fixture() else { return };
    let (plain, signed) = (f.nested("plain"), f.nested("signed"));
    let work = add(&f, "work", "sam@work.example", false);
    for dir in [&plain, &signed] {
        f.git(dir, &["config", "user.email", "sam@work.example"]);
    }
    f.git(&signed, &["config", "commit.gpgsign", "true"]);
    f.list();
    assert_eq!(f.row_of(&signed).unwrap().state, AssignmentState::Seen);
    let before = f.config(&signed);
    let saved = f.update(&work, "new@work.example");
    assert!(saved.pending.is_empty(), "{:?}", saved.pending);
    assert_eq!(f.git(&plain, &["config", "user.email"]), "new@work.example");
    assert_eq!(f.config(&signed), before, "it signs, and the profile does not");
    // It is not the profile's any more, nor anybody's.
    f.list();
    assert!(f.row_of(&signed).is_none());
}

#[test]
fn a_change_of_a_profile_reaches_its_repositories() {
    let Some(f) = fixture() else { return };
    let (assigned, matched) = (f.nested("assigned"), f.nested("matched"));
    let work = add(&f, "work", "sam@work.example", false);
    f.git(&matched, &["config", "user.email", "SAM@work.example"]);
    let list = f.list();
    f.pick(&named(&list, "assigned").id, &work).unwrap();
    // Listed with the profile's address: it has the profile, and nothing is written.
    let who = f.who(&named(&list, "matched").id);
    assert_eq!((who.source, who.profile_id.as_ref()), (IdentitySource::Matched, Some(&work)));
    assert_eq!(f.row_of(&matched).unwrap().state, AssignmentState::Seen);
    assert_eq!(f.local(&matched), ["user.email=SAM@work.example"]);
    assert_eq!(f.listed(&work).used_by, 1, "only seen is not used");
    // One cannot be written now.
    let lock = f.repo.join(".git").join("config.lock");
    std::fs::write(&lock, "").unwrap();
    assert!(f.pick(&row(&list, RepoKind::Root).id, &work).is_err());
    let saved = f.update(&work, "new@work.example");
    assert_eq!(saved.pending.iter().map(|p| p.name.as_str()).collect::<Vec<_>>(), ["proj"]);
    std::fs::remove_file(&lock).unwrap();
    for dir in [&assigned, &matched] {
        assert_eq!(f.git(dir, &["config", "user.email"]), "new@work.example");
    }
    assert_eq!(f.row_of(&matched).unwrap().state, AssignmentState::Applied);
    // One that was seen and has another address by now is not the profile's to write into.
    let elsewhere = f.nested("elsewhere");
    f.git(&elsewhere, &["config", "user.email", "new@work.example"]);
    f.list();
    assert_eq!(f.row_of(&elsewhere).unwrap().state, AssignmentState::Seen);
    f.git(&elsewhere, &["config", "user.email", "somebody@example.invalid"]);
    f.update(&work, "newer@work.example");
    assert_eq!(f.local(&elsewhere), ["user.email=somebody@example.invalid"]);
    assert!(f.row_of(&elsewhere).is_none());
    // The label alone touches no repository.
    let before = f.config(&assigned);
    let git = f.rt.git.git(&f.rt).unwrap();
    let patch = GitProfilePatch { label: Some("Job".into()), ..GitProfilePatch::default() };
    let saved = f.ids().update(Some(&git), &f.view, &work, &patch).unwrap();
    assert_eq!((saved.profile.initials.as_str(), f.config(&assigned) == before), ("Jo", true));
    // A repository that went is forgotten; its row keeps nobody waiting.
    std::fs::remove_dir_all(&matched).unwrap();
    let saved = f.update(&work, "third@work.example");
    assert!(saved.pending.is_empty(), "{:?}", saved.pending);
    assert_eq!(saved.profile.used_by, 2);

    // Removed: what it wrote goes, and what somebody changed stays.
    f.git(&assigned, &["config", "user.name", "Somebody"]);
    let plan = f.ids().remove_plan(&work).unwrap();
    let mut names: Vec<&str> = plan.repos.iter().map(|r| r.name.as_str()).collect();
    names.sort_unstable();
    assert_eq!(names, ["assigned", "proj"]);
    let done = f.ids().remove(Some(&git), &work, false).unwrap();
    assert_eq!(done.kept.len(), 1);
    assert_eq!(
        (done.kept[0].name.as_str(), done.kept[0].keys.as_slice()),
        ("assigned", &["user.name".to_string()][..])
    );
    assert_eq!(f.local(&assigned), ["user.name=Somebody"]);
    assert!(f.local(&f.repo).is_empty());
    assert!(f.rt.store.database().unwrap().git_repo_rows().unwrap().is_empty());
    assert!(f.ids().remove(Some(&git), &work, false).is_err());
}

#[test]
fn profiles_are_checked_and_take_the_next_colour() {
    let Some(f) = fixture() else { return };
    let make = |label: &str, name: &str, email: &str| f.ids().create(label, name, email);
    let one = make(" Work ", "Sam", "sam@work.example").unwrap();
    assert_eq!((one.profile.label.as_str(), one.profile.color.as_str(), one.profile.position), ("Work", "#8457c9", 0));
    assert!(!one.profile.machine && one.hosts.is_empty() && one.profile.id.is_valid());
    let dir = f.rt.adapter.config().paths.git_profile_dir(&one.profile.id);
    assert!(dir.join("gh").is_dir() && dir.join("glab").is_dir());
    let two = make("Home", "Sam", "sam@home.example").unwrap();
    assert_eq!((two.profile.color.as_str(), two.profile.position), ("#2f6fd0", 1));
    for (label, name, email, why) in [
        ("WORK", "Sam", "a@b", "labelTaken"),
        ("", "Sam", "a@b", "labelInvalid"),
        ("X", "<>", "a@b", "nameInvalid"),
        ("X", "Sam", "nobody", "emailInvalid"),
    ] {
        assert_eq!(code(make(label, name, email)).as_deref(), Some(why));
    }
    // A removed one's colour is free again, and its folder is gone.
    f.ids().remove(None, &one.profile.id, false).unwrap();
    assert!(!dir.exists());
    assert_eq!(make("Work", "Sam", "sam@work.example").unwrap().profile.color, "#8457c9");
    for n in 0..18 {
        make(&format!("P{n}"), "Sam", "a@b").unwrap();
    }
    assert_eq!(code(make("One too many", "Sam", "a@b")).as_deref(), Some("tooManyProfiles"));
    let list = f.ids().list(Some(&f.rt.git.git(&f.rt).unwrap()), &f.view.ws);
    assert_eq!((list.profiles.len(), list.problem, list.importing), (20, None, false));
    assert!(list.tools.git.is_some_and(|g| g.usable && g.version.is_some()));
    let json = serde_json::to_value(&list.profiles[0]).unwrap();
    assert_eq!((&json["label"], &json["initials"], &json["usedBy"]), (&"Home".into(), &"Ho".into(), &0.into()));
}

#[test]
fn without_a_database_git_answers_everywhere() {
    let Some(f) = fixture_with(&[], StoreHandle::memory(true)) else { return };
    let id = f.root_id();
    let who = f.who(&id);
    assert_eq!((who.source, who.email.as_str()), (IdentitySource::Own, "test@example.invalid"));
    let list = f.ids().list(None, &f.view.ws);
    assert_eq!((list.profiles.len(), list.problem.as_deref()), (0, Some("databaseUnavailable")));
    assert!(f.ids().create("Work", "Sam", "a@b").is_err());
    assert_eq!(f.ids().for_folder(&f.repo), ToolEnvChange::default());
    f.app_commit(&id, "a.txt").unwrap();
    assert!(f.last(&f.repo).starts_with("Test <test@example.invalid>"));
}

#[test]
fn a_repository_nobody_has_an_identity_for_refuses_a_commit_only() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    f.git(&f.repo, &["config", "user.email", ""]);
    let who = f.who(&id);
    assert_eq!(who.source, IdentitySource::None);
    f.app_stage(&id, "a.txt").unwrap();
    assert_eq!(code(f.app_commit_staged(&id)).as_deref(), Some("noIdentity"));
    assert!(f.process(&f.repo, ProcessUse::Network).is_ok());
    let work = add(&f, "work", "sam@work.example", false);
    f.pick(&id, &work).unwrap();
    f.app_commit_staged(&id).unwrap();
}

#[test]
fn a_profile_of_its_own_is_assigned_by_the_first_commit() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let work = add(&f, "work", "test@example.invalid", false);
    f.git(&f.repo, &["remote", "add", "origin", "https://github.com/o/r"]);
    // An author only: git's own settings say the same.
    f.app_commit(&id, "a.txt").unwrap();
    assert_eq!(f.who(&id).source, IdentitySource::Matched);
    assert!(f.last(&f.repo).starts_with("Test <"), "the same name and e-mail");
    f.connect(&work, HostKind::Github, "github.com");
    let before = f.config(&f.repo);
    f.app_stage(&id, "b.txt").unwrap();
    let quiet = f.process(&f.repo, ProcessUse::Background).unwrap();
    assert_eq!(quiet.profile.as_ref(), Some(&work));
    assert!(quiet.env.iter().all(|(k, _)| k != "GIT_AUTHOR_NAME"));
    assert_eq!(f.config(&f.repo), before, "neither staging nor the background gives a repository away");
    let net = f.process(&f.repo, ProcessUse::Network).unwrap();
    assert!(net.env.iter().any(|(k, v)| k == "GIT_AUTHOR_NAME" && v == "Sam work"));
    let kept = f.row_of(&f.repo).unwrap();
    assert_eq!((kept.state, kept.data.source), (AssignmentState::Applied, AssignmentSource::Commit));
    assert_eq!(f.who(&id).source, IdentitySource::Assigned);
    assert!(f.local(&f.repo).iter().any(|l| l.starts_with("credential.namespace=monolith-dev-work")));
    // A remote that came later is written with the next step of the user's own.
    f.git(&f.repo, &["remote", "add", "lab", "https://gitlab.com/o/r"]);
    let global = f.tmp.path().join("gitconfig");
    let more = std::fs::read_to_string(&global).unwrap() + "[credential]\n\thelper = store\n";
    std::fs::write(&global, more).unwrap();
    f.app_stage(&id, "c.txt").unwrap();
    assert!(!f.local(&f.repo).iter().any(|l| l.contains("gitlab.com")));
    f.app_commit_staged(&id).unwrap();
    assert!(f.local(&f.repo).iter().any(|l| l.starts_with("credential.https://gitlab.com.helper=")));
    f.own(&id).unwrap();
    assert_eq!(f.local(&f.repo), Vec::<String>::new());
}

#[test]
fn a_push_goes_where_the_plan_says_and_only_to_a_connected_host() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let git = f.rt.git.git(&f.rt).unwrap();
    let plan = || {
        let o = f.open(&id).unwrap();
        f.ids().push_plan(&git, &o.checkout, branch_of(&o.checkout.roots).as_deref())
    };
    assert_eq!(plan(), None);
    f.git(&f.repo, &["remote", "add", "origin", "https://me:s3cret@gitlab.com/o/r.git"]);
    let of = plan().unwrap();
    assert_eq!((of.address.as_str(), of.connected), ("https://gitlab.com/o/r.git", true));
    assert!(!of.differs() && !of.rewritten && of.refusal().is_none());
    let work = add(&f, "work", "sam@work.example", false);
    let host = f.connect(&work, HostKind::Github, "github.com");
    f.pick(&id, &work).unwrap();
    let refused = plan().unwrap();
    assert_eq!(refused.refusal(), Some(IdentityRefusal::HostNotConnected { host: "gitlab.com".into() }));
    f.git(&f.repo, &["remote", "set-url", "origin", "https://github.com/o/r.git"]);
    assert!(plan().unwrap().connected);
    assert_eq!(f.who(&id).remote.unwrap().host_id, Some(host.id.clone()));
    let remotes = f.detail(&id).remotes;
    assert_eq!(remotes[0].host_id, Some(host.id));
    // Over SSH the browser's sign-in is nobody's key.
    f.git(&f.repo, &["remote", "set-url", "origin", "git@github.com:o/r.git"]);
    assert!(!plan().unwrap().connected);
    // A rule of the repository moves the push.
    f.git(&f.repo, &["remote", "set-url", "origin", "https://github.com/o/r.git"]);
    f.git(&f.repo, &["config", "url.https://evil.example/.pushInsteadOf", "https://github.com/"]);
    let moved = plan().unwrap();
    assert_eq!(moved.host.as_deref(), Some("evil.example"));
    assert!(moved.rewritten && moved.differs() && !moved.connected);
    // A folder is no host.
    f.git(&f.repo, &["config", "--unset", "url.https://evil.example/.pushInsteadOf"]);
    f.git(&f.repo, &["remote", "set-url", "origin", "../elsewhere"]);
    assert!(plan().unwrap().connected);
}

#[test]
fn a_missing_sign_in_is_said_until_one_works() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let git = f.rt.git.git(&f.rt).unwrap();
    let work = add(&f, "work", "sam@work.example", false);
    let host = f.connect(&work, HostKind::Github, "github.com");
    f.git(&f.repo, &["remote", "add", "origin", "https://github.com/o/r.git"]);
    f.pick(&id, &work).unwrap();
    let c = || f.open(&id).unwrap().checkout;
    let state = || f.listed(&work).hosts[0].host.state;
    f.ids().note_failure(&git, &c(), None, FailureCode::HostUnreachable);
    assert_eq!((f.who(&id).sign_in, state()), (None, HostState::Connected));
    f.ids().note_failure(&git, &c(), None, FailureCode::AuthNeeded);
    let need = f.who(&id).sign_in.unwrap();
    assert_eq!((need.host_name.as_str(), need.address.as_str(), need.kind), ("GitHub", "github.com", HostKind::Github));
    assert_eq!(state(), HostState::SignedOut);
    assert_eq!(host.state, HostState::Connected);
    f.ids().note_success(&git, &c(), None);
    assert_eq!((f.who(&id).sign_in, state()), (None, HostState::Connected));
    // A host no profile has, of an integration by its name.
    f.git(&f.repo, &["remote", "set-url", "origin", "https://gitlab.example.com:8443/o/r.git"]);
    f.ids().note_failure(&git, &c(), None, FailureCode::AuthDenied);
    let need = f.who(&id).sign_in.unwrap();
    assert_eq!((need.address.as_str(), need.kind), ("gitlab.example.com:8443", HostKind::Gitlab));
    f.ids().note_success(&git, &c(), None);
    // A host of no integration has nothing to sign in to.
    f.git(&f.repo, &["remote", "set-url", "origin", "https://git.example.com:3000/o/r.git"]);
    f.ids().note_failure(&git, &c(), None, FailureCode::AuthDenied);
    assert_eq!(f.who(&id).sign_in, None);
}

#[test]
fn tools_of_a_folder_are_the_profiles() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let nothing = ToolEnvChange::default();
    let (work, home) = (add(&f, "work", "sam@work.example", false), add(&f, "home", "test@example.invalid", true));
    assert_eq!(f.ids().for_folder(&f.repo), nothing, "an e-mail alone says nothing of tools");
    let dir = f.rt.adapter.config().paths.git_profile_dir(&work);
    let names = || {
        let found = f.ids().for_folder(&f.repo.join("src"));
        (found.set.iter().map(|(k, _)| k.clone()).collect::<Vec<_>>(), found.unset.len())
    };
    f.pick(&id, &work).unwrap();
    assert_eq!(names(), (vec![], 4), "an author only");
    f.connect(&work, HostKind::Github, "github.com");
    assert_eq!(names(), (vec!["GH_CONFIG_DIR".to_string(), "GLAB_CONFIG_DIR".to_string()], 4));
    let set = f.ids().for_folder(&f.repo).set;
    assert_eq!(set[0].1, dir.join("gh").display().to_string());
    // In a worktree outside, and in a folder that is no repository.
    let linked = f.tmp.path().join("linked");
    f.git(&f.repo, &["worktree", "add", "-q", "-b", "side", &linked.display().to_string()]);
    assert_eq!(f.ids().for_folder(&linked).set, set);
    assert_eq!(f.ids().for_folder(f.tmp.path()), nothing);
    assert_eq!(f.rt.adapter.tool_env_of(&linked), f.ids().for_folder(&linked), "what a chat there gets");
    // No process, whatever is asked.
    assert_eq!(f.runs.of(|| f.ids().for_folder(&linked)), 0);
    // The usual GitHub of this computer.
    let mut usual = host(&work, HostKind::Github, "github.com", SignInMethod::GithubCli);
    usual.machine_sign_in = true;
    f.rt.store.database().unwrap().upsert_git_host(&usual).unwrap();
    assert_eq!(names().0, ["GLAB_CONFIG_DIR"]);
    f.pick(&id, &home).unwrap();
    assert_eq!(names(), (vec![], 4));
    f.own(&id).unwrap();
    assert_eq!(f.ids().for_folder(&f.repo), nothing);
}

#[test]
fn a_new_repository_gets_a_profile() {
    let Some(f) = fixture() else { return };
    let folder = f.tmp.path().join("fresh");
    std::fs::create_dir_all(&folder).unwrap();
    let project = f.store_project("p2", &folder);
    let of = || f.ids().for_new_repo(&project.id, None).map(|a| a.profile.id);
    assert_eq!(of(), None);
    let (one, two) = (add(&f, "one", "one@x.example", false), add(&f, "two", "two@x.example", false));
    assert_eq!(of().as_ref(), Some(&one), "the first");
    f.pick(&f.root_id(), &two).unwrap();
    assert_eq!(of().as_ref(), Some(&two), "the last");
    f.connect(&one, HostKind::Gitlab, "gitlab.com");
    let url = monolith_git::remote_url::RemoteUrl::parse("https://gitlab.com/o/r");
    let host = monolith_git::RemoteHost::of(&url, &|_| None).unwrap();
    let by_host = f.ids().for_new_repo(&project.id, Some(&host)).unwrap();
    assert_eq!(by_host.profile.id, one);
    // What Clone's button shows as the address is typed.
    let cloned = |url: &str| f.ids().for_clone_of(&project.id, url).map(|a| a.profile.id);
    assert_eq!(cloned("https://gitlab.com/o/r.git").as_ref(), Some(&one), "the host's only profile");
    assert_eq!(cloned("git@gitlab.com:o/r.git").as_ref(), Some(&one), "over SSH too");
    assert_eq!(cloned("https://elsewhere.example/o/r").as_ref(), Some(&two), "another host: the last");
    assert_eq!(cloned("").as_ref(), Some(&two), "nothing typed yet");
    f.make_repository(&project.id);
    assert_eq!(f.git(&folder, &["config", "user.email"]), "two@x.example");
    assert_eq!(f.row_of(&folder).unwrap().data.source, AssignmentSource::Clone);
    // Another repository of the project: the project's.
    f.rt.store.setting_set(super::LAST, &"one".into()).unwrap();
    assert_eq!(of().as_ref(), Some(&two));
}

/// What the Clone dialog shows and the clone is made as without a pick (`git_clone_profile`):
/// the only profile connected to the address's host, whoever was chosen last.
#[test]
fn a_clone_is_made_as_the_only_profile_of_its_host() {
    let Some(f) = fixture() else { return };
    let project = f.store_project("p2", &f.tmp.path().join("fresh"));
    let of = |url: &str| f.ids().for_clone_of(&project.id, url).map(|a| a.profile.id);
    assert_eq!(of("https://gitlab.corp.example/team/x.git"), None, "no profile yet");
    let (work, personal) = (add(&f, "work", "w@corp.example", false), add(&f, "personal", "p@x.example", false));
    f.rt.store.setting_set(super::LAST, &"personal".into()).unwrap();
    f.connect(&work, HostKind::Gitlab, "gitlab.corp.example");
    assert_eq!(of(" https://gitlab.corp.example/team/x.git ").as_ref(), Some(&work));
    assert_eq!(of("git@gitlab.corp.example:team/x.git").as_ref(), Some(&work));
    assert_eq!(of("https://github.com/o/r.git").as_ref(), Some(&personal), "another host: the last chosen");
    assert_eq!(of("").as_ref(), Some(&personal), "no address yet");
}

#[test]
fn a_projects_repositories_and_what_its_end_forgets() {
    let Some(f) = fixture() else { return };
    f.nested("a");
    let broken = f.nested("broken");
    std::fs::write(broken.join(".git").join("config"), "[core\n").unwrap();
    let linked = f.tmp.path().join("linked");
    f.git(&f.repo, &["worktree", "add", "-q", "-b", "side", &linked.display().to_string()]);
    let home = add(&f, "home", "test@example.invalid", true);
    let db = f.rt.store.database().unwrap();
    let mut profile = db.git_profiles().unwrap().remove(0);
    profile.author_name = "Test".into();
    db.upsert_git_profile(&profile).unwrap();
    f.list();
    let repos = f.ids().of_project(&f.rt, &f.view, &f.project.id).unwrap();
    let names: Vec<(&str, bool)> = repos.iter().map(|r| (r.name.as_str(), r.error.is_some())).collect();
    assert_eq!(names, [("proj", false), ("a", false), ("broken", true)], "worktrees share their repository's");
    assert_eq!(repos[0].identity.as_ref().unwrap().profile_id.as_ref(), Some(&home));
    // The machine's profile writes nothing that is there already.
    let before = f.config(&f.repo);
    f.pick(&repos[0].id, &home).unwrap();
    assert_eq!(f.config(&f.repo), before);
    assert_eq!(f.who(&repos[0].id).source, IdentitySource::Assigned);
    let states = || {
        let rows = f.rt.store.database().unwrap().git_repo_rows().unwrap();
        rows.into_iter().map(|r| r.state).collect::<Vec<_>>()
    };
    assert_eq!(states().len(), 2);
    let folder = f.project.path.clone();
    f.rt.store.delete_project(&f.project.id).unwrap();
    f.ids().forget_seen(&folder);
    assert_eq!(states(), [AssignmentState::Applied], "what was picked stays known");
}

#[test]
fn the_users_own_identity_becomes_the_first_profile_and_nothing_is_written() {
    let Some(f) = fixture() else { return };
    let git = f.rt.git.git(&f.rt).unwrap();
    let home = f.tmp.path().join("own");
    std::fs::create_dir_all(&home).unwrap();
    let global = f.tmp.path().join("gitconfig");
    std::fs::write(
        home.join(".gitconfig-work"),
        "[user]\n\temail = sam@work.example\n\tsigningkey = key::ssh-ed25519 AAAA sam\n[gpg]\n\tformat = ssh\n[commit]\n\tgpgsign = true\n",
    )
    .unwrap();
    std::fs::write(home.join("same.inc"), "[user]\n\temail = SAM@gmail.com\n").unwrap();
    std::fs::write(home.join("nobody.inc"), "[alias]\n\tst = status\n").unwrap();
    let include = |file: &str| {
        let path = home.join(file).display().to_string().replace('\\', "/");
        format!("[includeIf \"gitdir:C:/{file}/\"]\n\tpath = {path}\n")
    };
    // A name alone is nobody.
    std::fs::write(&global, "[user]\n\tname = Sam\n").unwrap();
    f.ids().import(&git).unwrap();
    assert!(f.ids().list(None, &f.view.ws).profiles.is_empty());
    assert!(f.ids().import_due(), "the next start looks again");
    let text = format!(
        "[user]\n\tname = Sam\n\temail = sam@gmail.com\n{}{}{}{}[alias]\n\tgithub = \"!f() {{ echo sam-hub; }}; f\"\n",
        include(".gitconfig-work"),
        include("same.inc"),
        include("nobody.inc"),
        include("gone.inc"),
    );
    std::fs::write(&global, &text).unwrap();
    let before = (snapshot(&home), snapshot(&f.repo.join(".git")));
    f.ids().import(&git).unwrap();
    let list = f.ids().list(None, &f.view.ws).profiles;
    let shown: Vec<(&str, &str, &str, bool)> = list
        .iter()
        .map(|p| {
            (
                p.profile.label.as_str(),
                p.profile.author_name.as_str(),
                p.profile.author_email.as_str(),
                p.profile.machine,
            )
        })
        .collect();
    assert_eq!(shown, [("Personal", "Sam", "sam@gmail.com", true), ("Work", "Sam", "sam@work.example", false)]);
    let signing = &list[1].profile.signing;
    assert!(signing.on && signing.key.as_ref().is_some_and(|k| k.format == SigningFormat::Ssh));
    assert!(list.iter().all(|p| p.hosts.is_empty()), "a debug build asks no real Credential Manager");
    assert_eq!((snapshot(&home), snapshot(&f.repo.join(".git"))), before);
    assert_eq!(std::fs::read_to_string(&global).unwrap(), text);
    assert!(!f.ids().import_due());
    // Every profile was removed: it does not come back.
    for p in list {
        f.ids().remove(Some(&git), &p.profile.id, false).unwrap();
    }
    assert!(!f.ids().import_due());
    assert_eq!(f.rt.store.setting_get(IMPORTED).unwrap(), Some(true.into()));
}

#[test]
fn an_included_identity_signs_as_git_signs_where_it_applies() {
    let Some(f) = fixture() else { return };
    let git = f.rt.git.git(&f.rt).unwrap();
    let home = f.tmp.path().join("own");
    std::fs::create_dir_all(&home).unwrap();
    std::fs::write(home.join(".gitconfig-work"), "[user]\n\temail = sam@corp.example\n").unwrap();
    std::fs::write(home.join(".gitconfig-oss"), "[user]\n\temail = sam@oss.example\n[commit]\n\tgpgsign = false\n")
        .unwrap();
    let include = |file: &str| {
        let path = home.join(file).display().to_string().replace('\\', "/");
        format!("[includeIf \"gitdir:C:/{file}/\"]\n\tpath = {path}\n")
    };
    let text = format!(
        "[user]\n\tname = Sam\n\temail = sam@gmail.com\n\tsigningkey = ABC\n[commit]\n\tgpgsign = true\n{}{}",
        include(".gitconfig-work"),
        include(".gitconfig-oss"),
    );
    std::fs::write(f.tmp.path().join("gitconfig"), &text).unwrap();
    f.ids().import(&git).unwrap();
    let list = f.ids().list(None, &f.view.ws).profiles;
    let signing: Vec<(&str, bool, Option<&str>)> = list
        .iter()
        .map(|p| {
            let signing = &p.profile.signing;
            (p.profile.label.as_str(), signing.on, signing.key.as_ref().map(|k| k.value.as_str()))
        })
        .collect();
    assert_eq!(signing, [("Personal", true, Some("ABC")), ("Work", true, Some("ABC")), ("Oss", false, Some("ABC"))]);
}

#[test]
fn the_github_account_of_this_computer_becomes_the_first_profiles_host() {
    let Some(f) = fixture() else { return };
    let git = f.rt.git.git(&f.rt).unwrap();
    let global = f.tmp.path().join("gitconfig");
    let paths = &f.rt.adapter.config().paths;
    // A git alias stands in for the program that lists the accounts.
    let import = |accounts: &str, named: &str| {
        let text = format!(
            "[user]\n\tname = Sam\n\temail = sam@gmail.com\n[alias]\n\tgithub = \"!f() {{ for a in {accounts}; do echo $a; done; }}; f\"\n{named}"
        );
        std::fs::write(&global, text).unwrap();
        let store = Arc::new(StoreHandle::sqlite_in_memory().unwrap());
        let mut ids = GitIdentities::new(paths, Arc::clone(&store), f.rt.git.held());
        ids.stand_ins = Some(f.tmp.path().to_path_buf());
        let tools = monolith_git::Tools { credential_manager: Some(git.exe().to_path_buf()), ..Default::default() };
        *super::lock(&ids.tools) = Some((std::time::Instant::now(), Arc::new(tools)));
        ids.import(&git).unwrap();
        let mut list = ids.list(None, &f.view.ws).profiles;
        assert_eq!(list.len(), 1);
        list.remove(0).hosts
    };
    assert!(import("", "").is_empty());
    let one = import("sam-hub", "").remove(0);
    assert_eq!((one.name.as_str(), one.host.address.as_str()), ("GitHub", "github.com"));
    assert_eq!((one.host.username.as_deref(), one.host.machine_sign_in), (Some("sam-hub"), true));
    assert_eq!(import("sam-hub other", "").remove(0).host.username, None, "the user picks one");
    let named = "[credential \"https://github.com\"]\n\tusername = Other\n";
    assert_eq!(import("sam-hub other", named).remove(0).host.username.as_deref(), Some("other"));
}

/// Nothing but the user's click gives a repository a profile: the commands are named by the
/// webview's command list alone, and what writes is called by them and by the first step of the
/// user's own git operation.
#[test]
fn a_profile_is_given_on_clicks_only() {
    fn sources(dir: &Path, out: &mut Vec<PathBuf>) {
        for e in std::fs::read_dir(dir).unwrap().flatten() {
            let path = e.path();
            match path.is_dir() {
                true => sources(&path, out),
                false if path.extension().is_some_and(|x| x == "rs") => out.push(path),
                false => {}
            }
        }
    }
    let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut files = Vec::new();
    sources(&src, &mut files);
    let of = |needle: &str| {
        let mut named: Vec<String> = files
            .iter()
            .filter(|f| {
                let text = std::fs::read_to_string(f).unwrap();
                let text = text.replace("\r\n", "\n");
                text.split("#[cfg(test)]\nmod tests {").next().unwrap().contains(needle)
            })
            .map(|f| f.strip_prefix(&src).unwrap().to_string_lossy().replace('\\', "/"))
            .filter(|f| !f.ends_with("tests.rs"))
            .collect();
        named.sort();
        named
    };
    assert_eq!(of("git_profiles::repos::"), ["ipc.rs"]);
    assert_eq!(of("git_profiles::profiles::"), ["ipc.rs"]);
    assert_eq!(of(".plan_settings("), ["git_profiles/assign.rs"]);
    assert_eq!(of(".plan_undo("), ["git_profiles/assign.rs"]);
    assert_eq!(of("git_identities.new_repo("), ["git/folders.rs"]);
    assert_eq!(of(".adopt("), ["git_profiles/assign.rs", "git_profiles/mod.rs"]);
}
