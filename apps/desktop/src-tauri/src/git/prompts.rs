//! The Prompt dialog's side in the core (docs/design/redesign/plan.md R7a): SSH's questions of an
//! operation the user started, asked in the window that started it.
//!
//! An operation that reaches a remote opens a [`PromptSession`] for its runs: a token that is good
//! while it runs, and the loopback port of this service. Git's SSH starts `monolith-relay` as
//! `SSH_ASKPASS` with both in its environment; the relay hands over the question, the operation's
//! channel shows it ([`OpEvent::Prompt`]) and the user's click answers it ([`Prompts::answer`]).
//! The port is open while an operation holds a session, closed when the last one ends, and takes
//! a few questions at a time.
//!
//! - Only an SSH key's passphrase or PIN and a host SSH does not know (with its key's
//!   fingerprint) are asked. Anything else SSH would ask, its warnings among them, is answered
//!   "no" without a dialog, and so is every question of a token no operation holds, or of one
//!   that ended.
//! - The answer goes to the relay and nowhere else: it is not kept, logged or sent back, and its
//!   buffer is zeroed.
//! - Nothing here approves anything of an agent's or writes to one: the question is SSH's, and so
//!   is what the answer does.

use std::collections::HashMap;
use std::io::BufReader;
use std::net::{Ipv4Addr, SocketAddr, SocketAddrV4, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use monolith_git::credential::Secret;
use monolith_relay::{Hint, MAX_ANSWER, read_request, write_answer};

use super::lock;
use super::views::{OpEvent, OpId, PromptKind};
use crate::runtime::CommandError;

/// What hears an operation's events, from any thread.
pub type Sink = Arc<dyn Fn(OpEvent) + Send + Sync>;

/// How long the relay may take to say its question.
const REQUEST_TIME: Duration = Duration::from_secs(5);
/// How long a question waits for the user.
const ANSWER_TIME: Duration = Duration::from_secs(15 * 60);
/// The longest name shown of a host or a key.
const MAX_NAME: usize = 255;
/// Connections served at once; more are closed at once.
const MAX_SERVED: usize = 8;

/// A question on screen.
struct Asked {
    token: String,
    kind: PromptKind,
    /// `Some` once the user answered or the question went: the answer, if any.
    answer: Mutex<Option<Option<Secret>>>,
    ready: Condvar,
}

impl Asked {
    fn settle(&self, answer: Option<Secret>) {
        let mut slot = lock(&self.answer);
        if slot.is_none() {
            *slot = Some(answer);
        }
        self.ready.notify_all();
    }
}

struct Session {
    op: OpId,
    sink: Sink,
}

/// The port while it is open, and what tells its thread to close it.
struct Listening {
    port: u16,
    closed: Arc<AtomicBool>,
}

#[derive(Default)]
struct Shared {
    /// Taken before `sessions` wherever both are.
    listening: Mutex<Option<Listening>>,
    sessions: Mutex<HashMap<String, Session>>,
    asked: Mutex<HashMap<u64, Arc<Asked>>>,
    last: AtomicU64,
    served: AtomicUsize,
}

/// The prompt service of this run. It listens while an operation needs it.
#[derive(Default)]
pub struct Prompts {
    shared: Arc<Shared>,
}

/// The token of one running operation; its questions go when it does.
pub struct PromptSession {
    shared: Arc<Shared>,
    token: String,
    port: u16,
}

impl PromptSession {
    /// What the operation's runs get in their environment.
    pub fn env(&self) -> (String, String) {
        (monolith_relay::ENV.to_string(), monolith_relay::env_value(self.port, &self.token))
    }
}

impl Drop for PromptSession {
    fn drop(&mut self) {
        let closed = {
            let mut listening = lock(&self.shared.listening);
            let mut sessions = lock(&self.shared.sessions);
            sessions.remove(&self.token);
            // The last one: nobody can be asked any more.
            if sessions.is_empty() { listening.take() } else { None }
        };
        if let Some(open) = closed {
            open.closed.store(true, Ordering::SeqCst);
            // Its thread waits for a connection: this one lets it see that it is over.
            let at = SocketAddr::V4(SocketAddrV4::new(Ipv4Addr::LOCALHOST, open.port));
            let _ = TcpStream::connect_timeout(&at, REQUEST_TIME);
        }
        let gone: Vec<Arc<Asked>> =
            lock(&self.shared.asked).values().filter(|a| a.token == self.token).cloned().collect();
        for asked in gone {
            asked.settle(None);
        }
    }
}

fn new_token() -> String {
    format!("{:032x}{:032x}", uuid::Uuid::new_v4().as_u128(), uuid::Uuid::new_v4().as_u128())
}

impl Prompts {
    /// A token for one operation, whose questions `sink` shows.
    pub fn open(&self, op: OpId, sink: Sink) -> Result<PromptSession, String> {
        let mut listening = lock(&self.shared.listening);
        let port = match listening.as_ref() {
            Some(open) => open.port,
            None => {
                let open = self.listen()?;
                let port = open.port;
                *listening = Some(open);
                port
            }
        };
        let token = new_token();
        lock(&self.shared.sessions).insert(token.clone(), Session { op, sink });
        Ok(PromptSession { shared: Arc::clone(&self.shared), token, port })
    }

    /// The port, open until the last session ends.
    fn listen(&self) -> Result<Listening, String> {
        let listener = TcpListener::bind(SocketAddr::V4(SocketAddrV4::new(Ipv4Addr::LOCALHOST, 0)))
            .map_err(|e| format!("the prompt service cannot listen: {e}"))?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        let closed = Arc::new(AtomicBool::new(false));
        let (shared, over) = (Arc::clone(&self.shared), Arc::clone(&closed));
        std::thread::Builder::new()
            .name("git-prompts".into())
            .spawn(move || {
                for stream in listener.incoming().flatten() {
                    if over.load(Ordering::SeqCst) {
                        break;
                    }
                    take(&shared, stream);
                }
                tracing::info!(port, "the prompt service stopped listening");
            })
            .map_err(|e| e.to_string())?;
        tracing::info!(port, "the prompt service listens on 127.0.0.1");
        Ok(Listening { port, closed })
    }

    /// The port is open (tests).
    #[cfg(test)]
    fn listening(&self) -> Option<u16> {
        lock(&self.shared.listening).as_ref().map(|open| open.port)
    }

    /// The user's answer to a question on screen (`None`: Cancel).
    pub fn answer(&self, id: u64, answer: Option<String>) -> Result<(), CommandError> {
        let asked = lock(&self.shared.asked).get(&id).cloned();
        let Some(asked) = asked else {
            return Err(CommandError::refused("gone", "this question is not asked any more"));
        };
        let answer = answer.map(Secret::from_typed);
        if answer.as_ref().is_some_and(|a| a.len() > MAX_ANSWER || a.reveal().contains(['\n', '\r', '\0'])) {
            return Err(super::invalid("not an answer"));
        }
        let answer = match asked.kind {
            // Only a yes trusts a host; anything else is a no.
            PromptKind::HostKey { .. } => answer.filter(|a| a.reveal() == "yes"),
            PromptKind::Passphrase { .. } | PromptKind::Pin { .. } => answer,
        };
        tracing::info!(id, answered = answer.is_some(), "a question of SSH was answered");
        asked.settle(answer);
        Ok(())
    }
}

/// A connection, served on a thread of its own while there are few; else closed at once.
fn take(shared: &Arc<Shared>, stream: TcpStream) {
    if shared.served.fetch_add(1, Ordering::SeqCst) >= MAX_SERVED {
        shared.served.fetch_sub(1, Ordering::SeqCst);
        tracing::info!("a call to the prompt service was closed: too many at once");
        return;
    }
    let shared = Arc::clone(shared);
    let spawned = std::thread::Builder::new().name("git-prompt".into()).spawn(move || {
        serve(&shared, stream);
        shared.served.fetch_sub(1, Ordering::SeqCst);
    });
    if let Err(e) = spawned {
        tracing::warn!(error = %e, "a question of SSH could not be taken");
    }
}

/// One question of the relay, to its end.
fn serve(shared: &Shared, stream: TcpStream) {
    if stream.set_read_timeout(Some(REQUEST_TIME)).is_err() {
        return;
    }
    let Ok(request) = read_request(&mut BufReader::new(&stream)) else {
        tracing::info!("a call to the prompt service was not a question");
        return;
    };
    let session = lock(&shared.sessions).get(&request.token).map(|s| (s.op, Arc::clone(&s.sink)));
    let kind = kind_of(&request.prompt, request.hint);
    let (Some((op, sink)), Some(kind)) = (session, kind) else {
        tracing::info!("a question of SSH was answered no: no operation asks it, or it is none Monolith asks");
        let _ = write_answer(&mut &stream, None);
        return;
    };
    let id = shared.last.fetch_add(1, Ordering::SeqCst) + 1;
    let asked = Arc::new(Asked {
        token: request.token.clone(),
        kind: kind.clone(),
        answer: Mutex::new(None),
        ready: Condvar::new(),
    });
    lock(&shared.asked).insert(id, Arc::clone(&asked));
    // The session may have ended meanwhile.
    if !lock(&shared.sessions).contains_key(&request.token) {
        asked.settle(None);
    }
    tracing::info!(op, id, "SSH asks the user");
    sink(OpEvent::Prompt { id, prompt: kind });
    let until = Instant::now() + ANSWER_TIME;
    let mut answer = lock(&asked.answer);
    while answer.is_none() {
        let left = until.saturating_duration_since(Instant::now());
        if left.is_zero() {
            *answer = Some(None);
            break;
        }
        answer = asked.ready.wait_timeout(answer, left).map(|(guard, _)| guard).unwrap_or_else(|e| e.into_inner().0);
    }
    let given = answer.take().flatten();
    drop(answer);
    lock(&shared.asked).remove(&id);
    let _ = write_answer(&mut &stream, given.as_ref().map(|s| s.reveal().as_bytes()));
    drop(given);
    sink(OpEvent::PromptEnded { id });
}

/// A short text of SSH's, as far as it is fit to be shown.
fn plain(text: &str) -> Option<String> {
    let text: String = text.trim().chars().filter(|c| !c.is_control()).take(MAX_NAME).collect();
    (!text.is_empty()).then_some(text)
}

/// The file name of a key path SSH names (`/c/Users/<user>/.ssh/id_ed25519`).
fn key_name(path: &str) -> Option<String> {
    plain(path.trim_matches(['\'', '"', ':', ' ']).rsplit(['/', '\\']).next()?)
}

/// The text between the first `start` and the next `end`.
fn between<'a>(text: &'a str, start: &str, end: &str) -> Option<&'a str> {
    let rest = &text[text.find(start)? + start.len()..];
    Some(&rest[..rest.find(end)?])
}

/// What OpenSSH asks, as the dialog shows it; `None` for what Monolith does not ask.
pub fn kind_of(prompt: &str, hint: Hint) -> Option<PromptKind> {
    let lower = prompt.to_ascii_lowercase();
    if lower.contains("continue connecting") {
        // A host it has no key of, with the key it shows. Its other questions are warnings (a
        // key that differs from the one known for the host's address): those are no.
        if !lower.contains("the authenticity of host '") {
            return None;
        }
        let host = between(prompt, "host '", "'").and_then(|h| plain(h.split(" (").next().unwrap_or(h)))?;
        let key = prompt.lines().find_map(|l| {
            let (kind, rest) = l.split_once(" key fingerprint is ")?;
            plain(&format!("{} {}", kind.trim(), rest.trim().trim_end_matches('.')))
        })?;
        return Some(PromptKind::HostKey { host, key });
    }
    if hint == Hint::Confirm {
        return None;
    }
    if lower.starts_with("enter passphrase for") {
        let named = between(prompt, "'", "'").or_else(|| prompt.get("Enter passphrase for ".len()..));
        let key = named.map(|n| n.trim_start_matches("key ")).and_then(key_name);
        return Some(PromptKind::Passphrase { key });
    }
    if lower.starts_with("enter pin for") {
        let key = prompt.rsplit(' ').find(|w| w.contains(['/', '\\'])).and_then(key_name);
        return Some(PromptKind::Pin { key });
    }
    None
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;
    use monolith_relay::{read_answer, write_request};

    fn sink() -> (Sink, Arc<Mutex<Vec<OpEvent>>>) {
        let heard = Arc::new(Mutex::new(Vec::new()));
        let kept = Arc::clone(&heard);
        (Arc::new(move |e| lock(&kept).push(e)), heard)
    }

    /// What the relay does, in a thread: one question, the answer.
    fn ask(env: &(String, String), hint: Hint, prompt: &str) -> std::thread::JoinHandle<Option<Vec<u8>>> {
        let (port, token) = monolith_relay::parse_env(&env.1).unwrap();
        let prompt = prompt.to_string();
        std::thread::spawn(move || {
            let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
            write_request(&mut stream, &token, hint, &prompt).unwrap();
            read_answer(&mut BufReader::new(stream)).unwrap()
        })
    }

    fn asked(heard: &Mutex<Vec<OpEvent>>) -> (u64, PromptKind) {
        let until = Instant::now() + Duration::from_secs(10);
        loop {
            if let Some((id, kind)) = lock(heard).iter().find_map(|e| match e {
                OpEvent::Prompt { id, prompt } => Some((*id, prompt.clone())),
                _ => None,
            }) {
                return (id, kind);
            }
            assert!(Instant::now() < until, "nothing was asked");
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    const PASSPHRASE: &str = "Enter passphrase for key '/c/Users/<user>/.ssh/id_ed25519': ";
    const HOST: &str = "The authenticity of host 'git.example.com (192.0.2.7)' can't be established.\n\
        ED25519 key fingerprint is SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU.\n\
        This key is not known by any other names.\n\
        Are you sure you want to continue connecting (yes/no/[fingerprint])? ";

    #[test]
    fn a_passphrase_is_asked_through_the_operation_and_answered_once() {
        let prompts = Prompts::default();
        let (events, heard) = sink();
        let session = prompts.open(7, events).unwrap();
        let env = session.env();
        assert_eq!(env.0, "MONOLITH_PROMPT");
        let relay = ask(&env, Hint::Plain, PASSPHRASE);
        let (id, kind) = asked(&heard);
        assert_eq!(kind, PromptKind::Passphrase { key: Some("id_ed25519".into()) });
        prompts.answer(id, Some("correct horse".into())).unwrap();
        assert_eq!(relay.join().unwrap().as_deref(), Some(&b"correct horse"[..]));
        assert_eq!(code(prompts.answer(id, Some("again".into()))), Some("gone".into()), "it was answered");
        let until = Instant::now() + Duration::from_secs(5);
        while !lock(&heard).iter().any(|e| matches!(e, OpEvent::PromptEnded { id: i } if *i == id)) {
            assert!(Instant::now() < until, "the dialog was not told it is over");
            std::thread::sleep(Duration::from_millis(10));
        }
        let text = format!("{:?}", lock(&heard));
        assert!(!text.contains("correct horse"), "the answer goes to the relay only");
    }

    fn code(r: Result<(), CommandError>) -> Option<String> {
        r.err().and_then(|e| e.code)
    }

    #[test]
    fn only_a_yes_trusts_a_host() {
        let prompts = Prompts::default();
        let (events, heard) = sink();
        let session = prompts.open(1, events).unwrap();
        let relay = ask(&session.env(), Hint::Plain, HOST);
        let (id, kind) = asked(&heard);
        let key = "ED25519 SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU".to_string();
        assert_eq!(kind, PromptKind::HostKey { host: "git.example.com".into(), key });
        prompts.answer(id, Some("yes please".into())).unwrap();
        assert_eq!(relay.join().unwrap(), None);
        let relay = ask(&session.env(), Hint::Plain, HOST);
        lock(&heard).clear();
        let (id, _) = asked(&heard);
        prompts.answer(id, Some("yes".into())).unwrap();
        assert_eq!(relay.join().unwrap().as_deref(), Some(&b"yes"[..]));
    }

    #[test]
    fn a_question_of_no_operation_or_of_another_kind_is_no() {
        let prompts = Prompts::default();
        let (events, heard) = sink();
        let session = prompts.open(1, events).unwrap();
        let env = session.env();
        // Another token on the same service.
        let other =
            (env.0.clone(), monolith_relay::env_value(monolith_relay::parse_env(&env.1).unwrap().0, &"e".repeat(64)));
        assert_eq!(ask(&other, Hint::Plain, PASSPHRASE).join().unwrap(), None);
        // A password, or a yes or no SSH did not explain.
        assert_eq!(ask(&env, Hint::Plain, "git@git.example.com's password: ").join().unwrap(), None);
        assert_eq!(ask(&env, Hint::Confirm, "Allow use of key id_ed25519?").join().unwrap(), None);
        assert!(lock(&heard).is_empty(), "nothing was shown");
        // A question of an operation that ended is no, also while it waits, and while another one
        // keeps the port open.
        let (events, _) = sink();
        let running = prompts.open(2, events).unwrap();
        let relay = ask(&env, Hint::Plain, PASSPHRASE);
        let (id, _) = asked(&heard);
        drop(session);
        assert_eq!(relay.join().unwrap(), None);
        assert_eq!(code(prompts.answer(id, Some("late".into()))), Some("gone".into()));
        assert_eq!(ask(&env, Hint::Plain, PASSPHRASE).join().unwrap(), None);
        drop(running);
    }

    #[test]
    fn the_port_is_open_only_while_an_operation_runs() {
        let prompts = Prompts::default();
        assert_eq!(prompts.listening(), None, "nothing listens before an operation");
        let (events, _) = sink();
        let first = prompts.open(1, Arc::clone(&events)).unwrap();
        let second = prompts.open(2, events).unwrap();
        let port = prompts.listening().unwrap();
        assert_eq!(monolith_relay::parse_env(&second.env().1).unwrap().0, port, "one port for both");
        drop(first);
        assert_eq!(prompts.listening(), Some(port), "the other one still runs");
        drop(second);
        assert_eq!(prompts.listening(), None);
        let until = Instant::now() + Duration::from_secs(10);
        while TcpStream::connect(("127.0.0.1", port)).is_ok() {
            assert!(Instant::now() < until, "the port stays open");
            std::thread::sleep(Duration::from_millis(20));
        }
        // The next operation opens it again.
        let (events, heard) = sink();
        let again = prompts.open(3, events).unwrap();
        let relay = ask(&again.env(), Hint::Plain, PASSPHRASE);
        let (id, _) = asked(&heard);
        prompts.answer(id, None).unwrap();
        assert_eq!(relay.join().unwrap(), None);
    }

    #[test]
    fn a_crowd_of_idle_calls_takes_a_few_threads_and_no_question() {
        let prompts = Prompts::default();
        let (events, heard) = sink();
        let session = prompts.open(1, events).unwrap();
        let port = monolith_relay::parse_env(&session.env().1).unwrap().0;
        // Calls that say nothing: past the few that wait for a question, each is closed at once.
        let idle: Vec<TcpStream> =
            (0..MAX_SERVED + 4).map(|_| TcpStream::connect(("127.0.0.1", port)).unwrap()).collect();
        let until = Instant::now() + Duration::from_secs(10);
        while prompts.shared.served.load(Ordering::SeqCst) < MAX_SERVED {
            assert!(Instant::now() < until, "the calls were not taken");
            std::thread::sleep(Duration::from_millis(20));
        }
        std::thread::sleep(Duration::from_millis(200));
        assert_eq!(prompts.shared.served.load(Ordering::SeqCst), MAX_SERVED, "no more are served at once");
        drop(idle);
        // Once they went, the relay's question is asked.
        let relay = ask(&session.env(), Hint::Plain, PASSPHRASE);
        let (id, _) = asked(&heard);
        prompts.answer(id, Some("pass".into())).unwrap();
        assert_eq!(relay.join().unwrap().as_deref(), Some(&b"pass"[..]));
    }

    #[test]
    fn what_the_user_types_is_one_line() {
        let prompts = Prompts::default();
        let (events, heard) = sink();
        let session = prompts.open(1, events).unwrap();
        let relay = ask(&session.env(), Hint::Plain, PASSPHRASE);
        let (id, _) = asked(&heard);
        assert_eq!(code(prompts.answer(id, Some("two\nlines".into()))), Some("invalid".into()));
        assert_eq!(code(prompts.answer(id, Some("x".repeat(MAX_ANSWER + 1)))), Some("invalid".into()));
        prompts.answer(id, None).unwrap();
        assert_eq!(relay.join().unwrap(), None);
    }

    #[test]
    fn what_ssh_asks_is_read_from_its_words() {
        for (prompt, hint, kind) in [
            (PASSPHRASE, Hint::Plain, Some(PromptKind::Passphrase { key: Some("id_ed25519".into()) })),
            (
                "Enter passphrase for C:\\Users\\<user>\\.ssh\\work: ",
                Hint::Plain,
                Some(PromptKind::Passphrase { key: Some("work".into()) }),
            ),
            (
                "Enter PIN for ED25519-SK key /c/Users/<user>/.ssh/id_ed25519_sk: ",
                Hint::Plain,
                Some(PromptKind::Pin { key: Some("id_ed25519_sk".into()) }),
            ),
            ("Password: ", Hint::Plain, None),
            ("Enter passphrase for key 'x': ", Hint::Confirm, None),
        ] {
            assert_eq!(kind_of(prompt, hint), kind, "{prompt}");
        }
        let changed = "Warning: the ECDSA host key for 'h.example' differs from the key for the IP address '192.0.2.1'\n\
            Offending key for IP in /c/Users/<user>/.ssh/known_hosts:3\n\
            Matching host key in /c/Users/<user>/.ssh/known_hosts:2\n\
            Are you sure you want to continue connecting (yes/no)? ";
        assert_eq!(kind_of(changed, Hint::Plain), None, "a warning is no question of Monolith's");
        let unshown = "The authenticity of host 'h.example' can't be established.\n\
            Are you sure you want to continue connecting (yes/no)? ";
        assert_eq!(kind_of(unshown, Hint::Plain), None, "a key that is not shown is not trusted");
    }
}
