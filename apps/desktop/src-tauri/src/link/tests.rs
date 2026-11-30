//! Links against a CLI of the test: every account folder has its own sign-in, `auth logout` signs it
//! out, and the sign-in processes themselves are played (profiles.rs runs the real ones).

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use monolith_adapter_claude::adapter::{AdapterConfig, BaseEnv, ClaudeAdapter};
use monolith_adapter_claude::runner::{CommandRunner, RunError, RunOutput, RunRequest};
use monolith_adapter_claude::signin::LINK_MARKER;
use monolith_core::{Paths, PlanKind, ProfileId};

use super::*;
use crate::store::StoreHandle;

#[derive(Clone, Copy, Default, PartialEq)]
enum SignIn {
    #[default]
    Out,
    Subscription,
    ApiKey,
    /// `auth status` prints nothing readable.
    Unreadable,
    /// `auth logout` does not sign it out.
    Stuck,
}

/// The CLI of a test.
#[derive(Default)]
struct Cli {
    folders: Mutex<HashMap<PathBuf, SignIn>>,
    runs: Mutex<Vec<String>>,
    /// No version answers.
    missing: bool,
    old: bool,
}

impl Cli {
    fn set(&self, folder: &Path, to: SignIn) {
        self.folders.lock().unwrap().insert(folder.to_path_buf(), to);
    }

    fn of(&self, folder: &Path) -> SignIn {
        self.folders.lock().unwrap().get(folder).copied().unwrap_or_default()
    }

    fn ran(&self, command: &str) -> usize {
        self.runs.lock().unwrap().iter().filter(|c| *c == command).count()
    }
}

impl CommandRunner for Cli {
    fn run(&self, request: &RunRequest) -> Result<RunOutput, RunError> {
        let command = request.args.join(" ");
        let out = |stdout: String, code: i32| Ok(RunOutput { exit_code: Some(code), stdout, stderr: String::new() });
        if command == "--version" {
            if self.missing {
                return Err(RunError::Spawn { program: "claude".into(), message: "not there".into() });
            }
            return out(format!("{} (Claude Code)\n", if self.old { "2.0.1" } else { "2.1.400" }), 0);
        }
        self.runs.lock().unwrap().push(command.clone());
        let var = |name: &str| request.env.iter().find(|(k, _)| k == name).map(|(_, v)| PathBuf::from(v));
        let folder = var("CLAUDE_CONFIG_DIR").expect("every account command has its folder");
        let state = self.of(&folder);
        if command == "auth logout" {
            if state != SignIn::Stuck {
                self.set(&folder, SignIn::Out);
            }
            return out("bye\n".into(), 0);
        }
        assert_eq!(command, "auth status --json");
        let json = |method: &str, plan: &str| {
            let logged_in = method != "none";
            format!(
                "{}\n",
                serde_json::json!({ "loggedIn": logged_in, "authMethod": method, "configDirectory": folder,
                    "loginExpiresAt": 1_900_000_000_000_i64, "subscriptionType": plan,
                    "orgId": "o1", "email": format!("{}@example.invalid", folder.display()) })
            )
        };
        match state {
            SignIn::Out => out(json("none", ""), 1),
            SignIn::Subscription | SignIn::Stuck => out(json("claude.ai", "team"), 0),
            SignIn::ApiKey => out(json("api_key", ""), 0),
            SignIn::Unreadable => out("no answer\n".into(), 1),
        }
    }
}

struct World {
    _tmp: tempfile::TempDir,
    rt: Arc<Runtime>,
    cli: Arc<Cli>,
}

fn world_with(cli: Cli) -> World {
    let tmp = tempfile::tempdir().unwrap();
    let paths = Paths { root: tmp.path().join("home") };
    for d in paths.protected_dirs() {
        std::fs::create_dir_all(d).unwrap();
    }
    let cli = Arc::new(cli);
    let rt = runtime(&paths, &cli);
    World { _tmp: tmp, rt, cli }
}

fn world() -> World {
    world_with(Cli::default())
}

/// A run over `paths` with this CLI and a new database.
fn runtime(paths: &Paths, cli: &Arc<Cli>) -> Arc<Runtime> {
    let exe = paths.root.join("claude.exe");
    std::fs::write(&exe, b"MZ: a test stands in for it").unwrap();
    let mut config = AdapterConfig::new(paths.clone(), "0.0.0-test", "ab".repeat(32));
    config.exe_override = Some(exe);
    config.min_exe_bytes = 0;
    config.base_env = BaseEnv::Fixed(vec![
        ("USERPROFILE".into(), paths.root.join("user").display().to_string()),
        ("SystemRoot".into(), r"C:\Windows".into()),
    ]);
    let runner: Arc<dyn CommandRunner> = Arc::clone(cli) as Arc<dyn CommandRunner>;
    let adapter = ClaudeAdapter::with_runner(config, Err("no bridge in unit tests".into()), runner);
    let store = Arc::new(StoreHandle::sqlite_in_memory().unwrap());
    Runtime::for_tests_with(paths, store, Arc::new(adapter))
}

impl World {
    /// A link whose sign-in runs: its id, its profile, the attempt and its terminal.
    fn link(&self, label: &str) -> (String, Profile, u64, Arc<Terminal>) {
        self.link_as(label, None)
    }

    /// The same, in a look the user chose.
    fn link_as(&self, label: &str, look: Option<&AccountLook>) -> (String, Profile, u64, Arc<Terminal>) {
        let reserved = self.rt.links.reserve().unwrap();
        let (profile, sign) = create(&self.rt, label, look).unwrap();
        let id = reserved.take(profile.clone(), sign);
        let (attempt, terminal) = self.attempt(&id);
        (id, profile, attempt, terminal)
    }

    fn attempt(&self, id: &str) -> (u64, Arc<Terminal>) {
        let (profile, attempt) = self.rt.links.begin(id, LoginMode::Browser).unwrap();
        let terminal = self.rt.terminals.add_login(&profile.id, LoginMode::Browser);
        assert!(self.rt.links.runs(id, attempt, &terminal.id));
        (attempt, terminal)
    }

    /// The process of an attempt ended: what it said.
    fn ends(&self, id: &str, attempt: u64, terminal: &Arc<Terminal>) -> Vec<serde_json::Value> {
        let said = listen(terminal);
        tauri::async_runtime::block_on(signed_in(&self.rt, terminal, id, attempt));
        self.rt.terminals.remove(&terminal.id);
        self.rt.links.over(id, attempt);
        said.lock().unwrap().clone()
    }

    fn cancel(&self, id: &str) -> Result<(), CommandError> {
        tauri::async_runtime::block_on(cancel(&self.rt, id))
    }

    fn stored(&self) -> Vec<Profile> {
        self.rt.db().unwrap().list_profiles().unwrap()
    }

    fn root(&self, profile: &Profile) -> PathBuf {
        self.rt.adapter.config().paths.profile_root(&profile.id)
    }

    fn folder(profile: &Profile) -> &Path {
        profile.home_dir.as_deref().unwrap()
    }

    /// The next start of the app over the same folders and database.
    fn finish_left(&self) -> Vec<Result<bool, CommandError>> {
        let left = self.rt.adapter.pending_links();
        left.into_iter().map(|p| tauri::async_runtime::block_on(finish_left(&self.rt, p))).collect()
    }
}

type Said = Arc<Mutex<Vec<serde_json::Value>>>;

fn listen(terminal: &Terminal) -> Said {
    let said: Said = Arc::default();
    let sink = Arc::clone(&said);
    terminal.attach(
        Channel::new(|_| Ok(())),
        Some(Channel::new(move |body| {
            if let tauri::ipc::InvokeResponseBody::Json(text) = body {
                sink.lock().unwrap().push(serde_json::from_str(&text).unwrap());
            }
            Ok(())
        })),
    );
    said
}

fn code<T>(r: Result<T, CommandError>) -> String {
    r.err().and_then(|e| e.code).unwrap_or_default()
}

/// Nothing is stored before the CLI reported the sign-in; then the row, the state and the plan
/// are there together, and the folder is an account's.
#[test]
fn an_account_is_stored_only_after_the_sign_in_worked() {
    let w = world();
    let (id, profile, attempt, terminal) = w.link("  Claude Work ");
    let root = w.root(&profile);
    assert!(root.join(LINK_MARKER).is_file() && World::folder(&profile).is_dir());
    assert!(w.stored().is_empty(), "a folder with a marker, nothing else");
    let marker = std::fs::read_to_string(root.join(LINK_MARKER)).unwrap();
    assert!(marker.contains("\"label\":\"Claude Work\"") && marker.contains("\"provider\":\"claude\""), "{marker}");
    let view = w.rt.links.view().unwrap();
    assert_eq!((view.phase, view.terminal_id.as_deref()), (LinkPhase::Browser, Some(terminal.id.as_str())));

    w.cli.set(World::folder(&profile), SignIn::Subscription);
    let said = w.ends(&id, attempt, &terminal);
    assert_eq!(said.len(), 1);
    assert_eq!(said[0]["type"], "linked");
    assert_eq!(said[0]["profile"]["profile"]["label"], "Claude Work");
    assert_eq!(said[0]["profile"]["signIn"], "signedIn");
    assert_eq!(said[0]["profile"]["plan"]["kind"], "organization", "known before any chat ran");
    // The e-mail the check saw: its page needs no second `auth status`.
    assert!(said[0]["profile"]["email"].as_str().is_some_and(|e| e.ends_with("@example.invalid")), "{}", said[0]);
    let runs = w.cli.ran("auth status --json");
    let stored = w.stored();
    assert_eq!(stored.len(), 1);
    assert!(stored[0].identity_pin.is_some());
    assert_eq!(stored[0].color, accounts::COLORS[0]);
    assert!(!root.join(LINK_MARKER).exists());
    let v = profiles::view_of(&w.rt, &profile.id).unwrap();
    assert_eq!(v.login_expires_at.map(|t| t.0), Some(1_900_000_000_000));
    assert_eq!(v.plan.unwrap().kind, PlanKind::Organization);
    assert!(v.email.is_some_and(|e| e.ends_with("@example.invalid")));
    assert_eq!(w.cli.ran("auth status --json"), runs, "from memory");
    assert!(w.rt.links.view().is_none());
    assert_eq!(code(w.cancel(&id)), "noLink", "it is an account now");
    assert!(w.root(&profile).is_dir());

    // The next one: another colour, and its name is not this one's.
    assert_eq!(code(create(&w.rt, "claude work", None)), "labelTaken");
    let (_, second, ..) = w.link("Claude Side");
    assert_eq!(second.color, accounts::COLORS[1]);
}

/// The colour and the sign chosen in the form are the account's once it is linked; a colour or a
/// sign there is not makes nothing.
#[test]
fn a_linked_account_has_the_look_chosen_for_it() {
    let w = world();
    let look =
        |color: &str, glyph: &str| AccountLook { color: color.into(), glyph: glyph.into(), emoji: None, letters: None };
    assert_eq!(code(create(&w.rt, "Claude Work", Some(&look("#123456", "rocket")))), "lookInvalid");
    assert_eq!(code(create(&w.rt, "Claude Work", Some(&look(accounts::COLORS[2], "logo")))), "lookInvalid");
    assert!(w.stored().is_empty() && w.rt.adapter.pending_links().is_empty(), "no folder was made");

    let chosen = look(&accounts::COLORS[4].to_uppercase(), "rocket");
    let (id, profile, attempt, terminal) = w.link_as("Claude Work", Some(&chosen));
    assert_eq!(profile.color, accounts::COLORS[4]);
    w.cli.set(World::folder(&profile), SignIn::Subscription);
    let said = w.ends(&id, attempt, &terminal);
    assert_eq!(said[0]["profile"]["glyph"], "rocket");
    let view = profiles::view_of(&w.rt, &profile.id).unwrap();
    assert_eq!((view.profile.color.as_str(), view.glyph.as_str()), (accounts::COLORS[4], "rocket"));
    assert_eq!(view.plan.unwrap().kind, PlanKind::Organization, "the plan beside it");

    // The letter is no sign to keep.
    let (id, profile, attempt, terminal) = w.link_as("Claude Side", Some(&look(accounts::COLORS[0], "initial")));
    w.cli.set(World::folder(&profile), SignIn::Subscription);
    w.ends(&id, attempt, &terminal);
    assert_eq!(profiles::view_of(&w.rt, &profile.id).unwrap().glyph, "initial");
    assert_eq!(accounts::load_meta(&w.rt, &profile.id).glyph, None);
}

/// Cancel before, during and after the sign-in: no account, no folder, no sign-in left.
#[test]
fn a_cancelled_link_leaves_nothing() {
    let w = world();
    // Nothing was signed in yet.
    let (id, profile, attempt, terminal) = w.link("Claude Work");
    let (rt, link) = (Arc::clone(&w.rt), id.clone());
    let cancelled = std::thread::spawn(move || tauri::async_runtime::block_on(cancel(&rt, &link)));
    // The process ends because it was closed; its check runs, and says nothing any more.
    while w.rt.links.view().is_some() {
        std::thread::yield_now();
    }
    assert!(w.ends(&id, attempt, &terminal).is_empty());
    assert!(cancelled.join().unwrap().is_ok());
    assert!(!w.root(&profile).exists() && w.stored().is_empty());
    assert_eq!(w.cli.ran("auth logout"), 0, "it was not signed in");

    // The sign-in had just worked when the user cancelled: it is signed out, and nothing is stored.
    let (id, profile, attempt, terminal) = w.link("Claude Work");
    let (rt, link) = (Arc::clone(&w.rt), id.clone());
    let cancelled = std::thread::spawn(move || tauri::async_runtime::block_on(cancel(&rt, &link)));
    while w.rt.links.view().is_some() {
        std::thread::yield_now();
    }
    w.cli.set(World::folder(&profile), SignIn::Subscription);
    assert!(w.ends(&id, attempt, &terminal).is_empty());
    assert!(cancelled.join().unwrap().is_ok());
    assert!(!w.root(&profile).exists() && w.stored().is_empty());
    assert!(w.cli.of(World::folder(&profile)) == SignIn::Out, "no signed-in folder");
    assert_eq!(w.cli.ran("auth logout"), 1);

    // After it ended without an account, whatever was signed in.
    let (id, profile, attempt, terminal) = w.link("Claude Work");
    w.cli.set(World::folder(&profile), SignIn::ApiKey);
    assert_eq!(w.ends(&id, attempt, &terminal)[0]["code"], "wrongKind");
    assert!(w.cancel(&id).is_ok());
    assert!(!w.root(&profile).exists() && w.stored().is_empty());
    assert!(w.cli.of(World::folder(&profile)) == SignIn::Out);
    // The name is free again, and the place of a link, too.
    assert!(w.rt.links.reserve().is_ok());
    assert!(create(&w.rt, "Claude Work", None).is_ok());
}

/// Every end without an account is said, and none is stored (the check that failed, too).
#[test]
fn an_end_without_an_account_is_said() {
    let w = world();
    for (state, end) in [(SignIn::Out, "notFinished"), (SignIn::ApiKey, "wrongKind"), (SignIn::Unreadable, "failed")] {
        let (id, profile, attempt, terminal) = w.link("Claude Work");
        w.cli.set(World::folder(&profile), state);
        let said = w.ends(&id, attempt, &terminal);
        assert_eq!(said.len(), 1, "{end}");
        assert_eq!((&said[0]["type"], &said[0]["code"]), (&"linkEnded".into(), &end.into()));
        assert_eq!(said[0]["message"].is_string(), end == "failed", "{said:?}");
        let view = w.rt.links.view().unwrap();
        assert_eq!((view.phase, view.terminal_id), (LinkPhase::Ended, None));
        assert!(w.stored().is_empty());

        // Again, in the same folder; now it works.
        w.cli.set(World::folder(&profile), SignIn::Subscription);
        let (attempt, terminal) = w.attempt(&id);
        assert_eq!(w.ends(&id, attempt, &terminal)[0]["type"], "linked");
        let stored = w.stored();
        assert_eq!(stored.len(), 1);
        assert_eq!(stored[0].id, profile.id);
        w.rt.db().unwrap().delete_profile(&profile.id).unwrap();
    }
}

/// A database that takes nothing: said, and the folder stays a link.
#[test]
fn a_link_that_cannot_be_stored_is_said() {
    let w = world();
    let (id, profile, attempt, terminal) = w.link("Claude Work");
    w.cli.set(World::folder(&profile), SignIn::Subscription);
    w.rt.store.set_writable(false).unwrap();
    let said = w.ends(&id, attempt, &terminal);
    assert_eq!((&said[0]["type"], &said[0]["code"]), (&"linkEnded".into(), &"failed".into()));
    w.rt.store.set_writable(true).unwrap();
    assert!(w.stored().is_empty() && w.root(&profile).join(LINK_MARKER).is_file());
}

/// "Open again" and "Use a console" end the sign-in that runs: only the last one's end counts, but
/// one that had worked is the account.
#[test]
fn only_the_last_sign_in_of_a_link_counts() {
    let w = world();
    let (id, profile, first, terminal) = w.link("Claude Work");
    let (second, again) = w.attempt(&id);
    assert!(!w.rt.links.runs(&id, first, &terminal.id), "a late start of the first is not wanted");
    assert!(w.ends(&id, first, &terminal).is_empty(), "nobody waits for the first");
    assert_eq!(w.rt.links.view().unwrap().phase, LinkPhase::Browser, "the second runs on");
    w.cli.set(World::folder(&profile), SignIn::Subscription);
    assert_eq!(w.ends(&id, second, &again)[0]["type"], "linked");

    let (id, profile, first, terminal) = w.link("Claude Side");
    let (second, again) = w.attempt(&id);
    w.cli.set(World::folder(&profile), SignIn::Subscription);
    assert_eq!(w.ends(&id, first, &terminal)[0]["type"], "linked");
    assert!(w.ends(&id, second, &again).is_empty());
    assert_eq!(w.stored().len(), 2);
}

/// Where the CLI does not say, or does not sign out, folder and marker stay for the next start. The
/// marker keeps the cancel: however its sign-in reads by then, it is never stored.
#[test]
fn what_cannot_be_cleaned_up_now_is_later() {
    for state in [SignIn::Unreadable, SignIn::Stuck] {
        let w = world();
        let (id, profile, attempt, terminal) = w.link("Claude Work");
        w.ends(&id, attempt, &terminal);
        w.cli.set(World::folder(&profile), state);
        assert_eq!(code(w.cancel(&id)), "linkCleanupLater");
        let marker = std::fs::read_to_string(w.root(&profile).join(LINK_MARKER)).unwrap();
        assert!(marker.contains("\"cancelled\":true") && marker.contains("\"label\":\"Claude Work\""), "{marker}");
        assert!(w.stored().is_empty());
        assert!(w.rt.links.reserve().is_ok(), "another link may begin");
        // Still not known, or still signed in: it stays.
        assert_eq!(code(w.finish_left().remove(0)), "linkCleanupLater");
        assert!(w.root(&profile).is_dir() && w.stored().is_empty());
        // Now the sign-in reads as usable: still no account; it is signed out and goes.
        w.cli.set(World::folder(&profile), SignIn::Subscription);
        assert!(matches!(w.finish_left()[..], [Ok(false)]));
        assert!(!w.root(&profile).exists() && w.stored().is_empty());
        assert!(w.cli.of(World::folder(&profile)) == SignIn::Out, "no signed-in folder");
    }
}

/// The app ends while a cancel waits for the sign-in to close: the marker already says it, so the
/// sign-in that worked meanwhile is no account at the next start.
#[test]
fn a_cancel_is_kept_before_the_sign_in_ends() {
    let w = world();
    let (id, profile, ..) = w.link("Claude Work");
    let running = w.rt.links.interrupt(&id, true).unwrap();
    tauri::async_runtime::block_on(mark_cancelled(&w.rt, &profile));
    drop(running);
    w.rt.links.drop_link(&id);
    w.cli.set(World::folder(&profile), SignIn::Subscription);
    assert!(matches!(w.finish_left()[..], [Ok(false)]));
    assert!(!w.root(&profile).exists() && w.stored().is_empty());
    assert!(w.cli.of(World::folder(&profile)) == SignIn::Out);
}

/// The next start: a sign-in that had worked is finished, everything else goes.
#[test]
fn the_next_start_finishes_or_removes_what_a_run_left() {
    let w = world();
    let (_, worked, ..) = w.link("Claude Work");
    w.rt.links.drop_link(&w.rt.links.view().unwrap().link_id);
    let (_, not, ..) = w.link("Claude Side");
    w.rt.links.drop_link(&w.rt.links.view().unwrap().link_id);
    let (_, key, ..) = w.link("Claude Key");
    w.rt.links.drop_link(&w.rt.links.view().unwrap().link_id);
    w.cli.set(World::folder(&worked), SignIn::Subscription);
    w.cli.set(World::folder(&key), SignIn::ApiKey);
    let mut done: Vec<bool> = w.finish_left().into_iter().map(|r| r.unwrap()).collect();
    done.sort_unstable();
    assert_eq!(done, [false, false, true]);
    let stored = w.stored();
    assert_eq!(stored.iter().map(|p| p.label.as_str()).collect::<Vec<_>>(), ["Claude Work"]);
    assert!(stored[0].identity_pin.is_some());
    let email = profiles::view_of(&w.rt, &stored[0].id).unwrap().email;
    assert!(email.is_some_and(|e| e.ends_with("@example.invalid")), "the check's e-mail is kept");
    assert!(w.root(&worked).is_dir() && !w.root(&not).exists() && !w.root(&key).exists());
    assert!(w.cli.of(World::folder(&key)) == SignIn::Out);
    assert!(w.rt.adapter.pending_links().is_empty(), "nothing is left");

    // A name that was taken meanwhile, and a marker that stayed beside its account.
    let (_, again, ..) = w.link("Claude Side");
    w.rt.links.drop_link(&w.rt.links.view().unwrap().link_id);
    w.cli.set(World::folder(&again), SignIn::Subscription);
    let mut other = stored[0].clone();
    other.id = ProfileId::new("zz99yy88");
    other.label = "claude side".into();
    w.rt.db().unwrap().upsert_profile(&other).unwrap();
    std::fs::write(w.root(&worked).join(LINK_MARKER), b"{}").unwrap();
    assert!(w.finish_left().into_iter().all(|r| r.is_ok()));
    let labels: Vec<String> = w.stored().into_iter().map(|p| p.label).collect();
    assert!(labels.contains(&"Claude Side 2".to_string()) && labels.contains(&"Claude Work".to_string()), "{labels:?}");
    assert!(w.rt.adapter.pending_links().is_empty());
}

/// A marker nobody can read was written by a run that ended before any sign-in.
#[test]
fn a_torn_marker_goes_with_its_folder() {
    let w = world();
    let (_, torn, ..) = w.link("Claude Work");
    w.rt.links.drop_link(&w.rt.links.view().unwrap().link_id);
    std::fs::write(w.root(&torn).join(LINK_MARKER), b"{\"prov").unwrap();
    w.cli.set(World::folder(&torn), SignIn::Subscription);
    assert!(w.finish_left()[0].is_err(), "signed in under no name: left alone");
    assert!(w.root(&torn).is_dir() && w.stored().is_empty());
    w.cli.set(World::folder(&torn), SignIn::Out);
    assert!(matches!(w.finish_left()[..], [Ok(false)]));
    assert!(!w.root(&torn).exists());
}

/// The sweep runs once, and never while a link is made or runs.
#[test]
fn the_sweep_waits_for_a_link() {
    let w = world();
    let (id, profile, ..) = w.link("Claude Work");
    sweep(&w.rt);
    assert!(!w.rt.links.lock().swept && w.root(&profile).is_dir());
    w.rt.links.drop_link(&id);
    let reserved = w.rt.links.reserve().unwrap();
    sweep(&w.rt);
    assert!(!w.rt.links.lock().swept);
    drop(reserved);
    sweep(&w.rt);
    assert!(w.rt.links.lock().swept);
    let gone = || !w.root(&profile).exists();
    for _ in 0..500 {
        if gone() {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    assert!(gone(), "it was signed out");
}

#[test]
fn one_link_at_a_time_and_only_with_a_program() {
    let w = world();
    let (id, ..) = w.link("Claude Work");
    assert_eq!(code(w.rt.links.reserve()), "linkRunning");
    assert_eq!(code(create(&w.rt, "CLAUDE work", None)), "labelTaken", "the one being linked has it");
    assert_eq!(code(w.rt.links.begin("link-99", LoginMode::Browser)), "noLink");
    assert_eq!(code(w.rt.links.interrupt("link-99", true)), "noLink");
    w.rt.links.drop_link(&id);
    let reserved = w.rt.links.reserve().unwrap();
    assert_eq!(code(w.rt.links.reserve()), "linkRunning", "one is being made");
    drop(reserved);
    assert!(w.rt.links.reserve().is_ok());

    let ready = |w: &World| tauri::async_runtime::block_on(program(&w.rt));
    assert!(ready(&w).is_ok());
    let old = world_with(Cli { old: true, ..Cli::default() });
    assert_eq!(code(ready(&old)), "programTooOld");
    let missing = world_with(Cli { missing: true, ..Cli::default() });
    assert!(ready(&missing).is_err());
}

#[test]
fn the_policys_word_is_said_where_the_method_is_wrong() {
    let w = world();
    let (_, profile, ..) = w.link("Claude Work");
    w.cli.set(World::folder(&profile), SignIn::ApiKey);
    let check = tauri::async_runtime::block_on(w.rt.adapter.check_sign_in(&profile)).unwrap();
    let end = |enforced| match verdict(&profile, &check, enforced) {
        Verdict::Ended(end, message) => (end, message),
        Verdict::Usable(_) => panic!("an API key is no subscription"),
    };
    assert_eq!(end(false), (LinkEnd::WrongKind, None));
    assert_eq!(end(true), (LinkEnd::Refused, None));
}
