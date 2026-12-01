//! The chat's background-work controls: stop one task,
//! move foreground work to the background, read a task's output, drop a queued message,
//! and close an idle chat to make room for another (automatic eviction).
//!
//! Every control is the user's click ([`UserAction`]) except the output refresh of an
//! expander the user opened ([`ViewOpen`]). Each checks what it names against what
//! the chat knows before anything is written: an unknown or ended task, a call that is not
//! running in the foreground, a message no longer queued is refused without a write. An
//! error answer from the CLI (these requests are undocumented for raw clients) is
//! `notAvailable`.
//!
//! A task's output comes from a passive tail of the CLI's output file where one exists
//! (no stdin write, at most once a second), else from `get_task_output` (at most every 2 s
//! per task). The file is the one the CLI named (a shell's launch result while it runs, the
//! task's end), else the one found by the task's id ([`find_output`]). The file is read only
//! as a plain file with one name whose open handle lies in the profile's `CLAUDE_CODE_TMPDIR`
//! ([`tail`]): an agent can put a link or a hard link to another account's credentials at that
//! name, and nothing makes Monolith read it. Output is untrusted text: its colours stay
//! ([`terminal_text`]), every other terminal sequence and control is removed, secret-shaped
//! words masked.

use std::io::{Seek, SeekFrom};
use std::path::{Path, PathBuf};

use super::*;
use crate::platform::{self, OpenedFile};

/// The output tail a read returns at most (the CLI's own `get_task_output` tail).
pub const MAX_OUTPUT_BYTES: u64 = 8 << 10;
/// The output file is read at most this often per task.
const TAIL_EVERY_MS: i64 = 1000;
/// Folders under `<tmp>\claude\` (one per folder a chat of the account ran in, kept for as long
/// as the CLI keeps its sessions) and under those (one per conversation) looked into for an
/// output file the CLI did not name, at most.
const MAX_LOOKS: usize = 4096;

/// What asked for a task's output: the user's click, or the expander the user opened
/// while it shows.
#[derive(Debug)]
pub enum OutputTrigger<'a> {
    Click(&'a UserAction),
    Visible(&'a ViewOpen),
}

impl OutputTrigger<'_> {
    fn grant(&self) -> ReadGrant {
        match self {
            OutputTrigger::Click(by) => ReadGrant::from(*by),
            OutputTrigger::Visible(view) => ReadGrant::from(*view),
        }
    }
}

/// A task's latest output (`session_task_output`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TaskOutput {
    /// The last [`MAX_OUTPUT_BYTES`] with its colours ([`terminal_text`]): from its first whole
    /// line when it is cut.
    pub text: String,
    /// How large the whole output is, when known.
    pub total_bytes: u64,
    /// `text` is only the end of it.
    pub truncated: bool,
    /// `file` (the passive tail) or `cli` (`get_task_output`).
    pub source: &'static str,
    /// The previous read, returned again because the rate does not allow a new one yet.
    pub cached: bool,
}

/// Removes terminal sequences (CSI, OSC, other escapes) and the control characters
/// [`stream::clean_text`] removes: plain text.
pub fn strip_terminal(text: &str) -> String {
    terminal(text, false)
}

/// Output as a terminal colours it: its colour and weight sequences (SGR, `ESC [ … m` with
/// numbers only) kept, every other terminal sequence removed (cursor moves, titles, links) and the
/// control characters [`stream::clean_text`] removes. The UI draws the SGR as colours and never
/// interprets anything else.
pub fn terminal_text(text: &str) -> String {
    terminal(text, true)
}

/// The longest SGR parameter list kept; a longer one is no colour a program asks for.
const MAX_SGR: usize = 64;

fn terminal(text: &str, keep_sgr: bool) -> String {
    let mut out = String::with_capacity(text.len());
    // What lies between kept sequences, cleaned as a whole.
    let mut plain = String::new();
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '\u{1b}' => match chars.peek() {
                Some('[') => {
                    chars.next();
                    // Parameters and intermediates, then one final byte (0x40-0x7e).
                    let mut params = String::new();
                    let mut last = None;
                    for x in chars.by_ref() {
                        if ('\u{40}'..='\u{7e}').contains(&x) {
                            last = Some(x);
                            break;
                        }
                        params.push(x);
                    }
                    let sgr = last == Some('m')
                        && params.len() <= MAX_SGR
                        && params.chars().all(|x| x.is_ascii_digit() || matches!(x, ';' | ':'));
                    if keep_sgr && sgr {
                        out.push_str(&stream::clean_text(&plain));
                        plain.clear();
                        out.push_str("\u{1b}[");
                        out.push_str(&params);
                        out.push('m');
                    }
                }
                Some(']' | 'P' | '_' | '^') => {
                    chars.next();
                    // Up to BEL or ST (ESC \).
                    while let Some(x) = chars.next() {
                        if x == '\u{7}' {
                            break;
                        }
                        if x == '\u{1b}' && chars.peek() == Some(&'\\') {
                            chars.next();
                            break;
                        }
                    }
                }
                Some(_) => {
                    // Intermediate bytes (0x20-0x2f), then the final one (`ESC ( B`).
                    for x in chars.by_ref() {
                        if !(' '..='/').contains(&x) {
                            break;
                        }
                    }
                }
                None => {}
            },
            '\u{9b}' => {
                for x in chars.by_ref() {
                    if ('\u{40}'..='\u{7e}').contains(&x) {
                        break;
                    }
                }
            }
            '\r' if chars.peek() == Some(&'\n') => {}
            c => plain.push(c),
        }
    }
    out.push_str(&stream::clean_text(&plain));
    out
}

/// The output file of `task_id` inside `tmp` (the profile's `CLAUDE_CODE_TMPDIR`): the one
/// the CLI named (`output_file`), else the one [`find_output`] finds. None when there is none
/// or it lies outside `tmp` (links resolved). What is there when it is read is [`tail`]'s to
/// check.
pub(super) fn output_file(
    tmp: &Path,
    named: Option<&str>,
    conversation: Option<&str>,
    task_id: &str,
) -> Option<PathBuf> {
    if !control::safe_id(task_id) {
        return None;
    }
    let root = std::fs::canonicalize(tmp).ok()?;
    let candidate = match named.map(PathBuf::from).filter(|p| p.is_absolute()) {
        Some(p) => p,
        None => find_output(&root.join("claude"), conversation.filter(|c| control::safe_id(c)), task_id)?,
    };
    let real = std::fs::canonicalize(&candidate).ok()?;
    if !real.starts_with(&root) || !real.is_file() {
        return None;
    }
    Some(real)
}

/// `<base>\<project>\<conversation>\tasks\<id>.output` for a task whose file the CLI did not
/// name: the chat's conversation in every project folder first, then every other conversation
/// (a task id is the CLI's random name, so it is this task's wherever it lies), at most
/// [`MAX_LOOKS`] folders. The project folder is the CLI's hash of the folder the chat runs in;
/// an account that ran chats in many folders has many, in no order that helps.
fn find_output(base: &Path, conversation: Option<&str>, task_id: &str) -> Option<PathBuf> {
    let name = format!("{task_id}.output");
    let projects: Vec<PathBuf> = std::fs::read_dir(base).ok()?.flatten().take(MAX_LOOKS).map(|d| d.path()).collect();
    if let Some(c) = conversation
        && let Some(p) = projects.iter().map(|d| d.join(c).join("tasks").join(&name)).find(|p| p.is_file())
    {
        return Some(p);
    }
    let mut looks = projects.len();
    for project in &projects {
        let Ok(conversations) = std::fs::read_dir(project) else { continue };
        for c in conversations.flatten() {
            looks += 1;
            if looks > MAX_LOOKS {
                return None;
            }
            let p = c.path().join("tasks").join(&name);
            if p.is_file() {
                return Some(p);
            }
        }
    }
    None
}

/// The last [`MAX_OUTPUT_BYTES`] of the output file at `path`, read only as a plain file with
/// one name ([`platform::open_plain_file`]: a link or a hard link is refused) whose open handle
/// lies inside `tmp` (a folder swapped for a junction after [`output_file`] looked is caught).
pub(super) fn tail(tmp: &Path, path: &Path) -> std::io::Result<TaskOutput> {
    let refused = |what: &str| std::io::Error::new(std::io::ErrorKind::PermissionDenied, what.to_string());
    let (mut f, len) = match platform::open_plain_file(path)? {
        OpenedFile::Plain { file, len } => (file, len),
        OpenedFile::Link => return Err(refused("it is a link")),
        OpenedFile::HardLinked => return Err(refused("it has another name too")),
        OpenedFile::NotFile => return Err(refused("it is no file")),
    };
    let root = std::fs::canonicalize(tmp)?;
    if !platform::final_path(&f)?.starts_with(&root) {
        return Err(refused("it lies outside the account's temporary folder"));
    }
    let start = len.saturating_sub(MAX_OUTPUT_BYTES);
    f.seek(SeekFrom::Start(start))?;
    let mut buf = Vec::with_capacity(usize::try_from(len - start).unwrap_or(0));
    f.take(MAX_OUTPUT_BYTES).read_to_end(&mut buf)?;
    let text = String::from_utf8_lossy(&buf);
    let text = if start > 0 { from_whole_line(&text) } else { &text };
    Ok(TaskOutput { text: shown(text), total_bytes: len, truncated: start > 0, source: "file", cached: false })
}

/// The end of an output that was cut: from its first whole line, so no half character, line or
/// colour sequence starts it; a cut inside one long line starts at the next whole character.
fn from_whole_line(text: &str) -> &str {
    let text = text.trim_start_matches('\u{fffd}');
    match text.find('\n') {
        Some(at) if at + 1 < text.len() => &text[at + 1..],
        _ => text,
    }
}

/// Output as the user sees it: its colours kept ([`terminal_text`]), every other terminal
/// sequence and control removed, secret-shaped words masked.
fn shown(text: &str) -> String {
    monolith_core::redact::redact(&terminal_text(text)).into_owned()
}

fn not_available(message: impl std::fmt::Display) -> CoreError {
    policy("notAvailable", format!("not available: {message}"))
}

impl ChatShared {
    /// The running process, ready for input, or `notRunning`.
    pub(super) fn live_proc(&self) -> Result<Arc<Proc>, CoreError> {
        self.current()
            .filter(|p| *p.ready.borrow() && !*p.exited.borrow() && p.input.is_open())
            .ok_or_else(|| policy("notRunning", "no process runs"))
    }

    /// The one `cancel_async_message` path (cancel, Take back and Send
    /// now): only a message this chat sent while a turn ran that no turn answered yet
    /// (`queued`; else `notQueued` without a write). A receipt that says `cancelled: false`
    /// means the CLI read it first: `notQueued` too, and it no longer counts as queued.
    /// Returns the withdrawn message (its content, for Send now).
    pub(super) async fn withdraw_queued(
        &self,
        proc: &Arc<Proc>,
        by: &UserAction,
        item_id: &str,
    ) -> Result<actions::QueuedMessage, CoreError> {
        if !lock(&self.state).queued.iter().any(|q| q.uuid == item_id) {
            return Err(policy("notQueued", "that message is not waiting any more"));
        }
        let request = UserRequest::CancelAsyncMessage { message_uuid: item_id.to_string() };
        let receipt = self.task_control(proc, by, request).await?;
        let mut st = lock(&self.state);
        let at = st.queued.iter().position(|q| q.uuid == item_id);
        let message = at.map(|i| st.queued.remove(i));
        // shape: `{cancelled}`; a reply without the field is taken as done.
        if receipt.get("cancelled").and_then(Value::as_bool) == Some(false) {
            return Err(policy("notQueued", "Claude Code has already read this message"));
        }
        message.ok_or_else(|| policy("notQueued", "that message is not waiting any more"))
    }

    /// A control the user asked for, with the CLI's error as `notAvailable`.
    async fn task_control(&self, proc: &Arc<Proc>, by: &UserAction, request: UserRequest) -> Result<Value, CoreError> {
        match self.client(proc).user(by, request, self.options.chat_control_timeout).await {
            Ok(v) => Ok(v),
            Err(e) => Err(not_available(stream::clean_text(stream::truncate(&e.to_string(), 500).0))),
        }
    }
}

impl ChatSession {
    /// Stops one task (`stop_task`, the user's click): a task this chat knows runs (the
    /// CLI's registry or its live set); anything else is `unknownTask`, without a write. The
    /// CLI's answer says nothing: `{}` for anything, an ended or unknown task too.
    /// Only the task's own end (`taskEnded`, from its `task_notification`)
    /// says that it stopped.
    pub async fn stop_task(&self, by: &UserAction, task_id: &str) -> Result<(), CoreError> {
        let proc = self.shared.live_proc()?;
        if !control::safe_id(task_id) || !lock(&self.shared.mapper).task_is_live(task_id) {
            return Err(policy("unknownTask", "no running task has that id"));
        }
        tracing::info!(session = %self.id, by = by.command(), "stop one task");
        let request = UserRequest::StopTask { task_id: task_id.to_string() };
        self.shared.task_control(&proc, by, request).await.map(|_| ())
    }

    /// Moves foreground work to the background (`background_tasks`, Ctrl+B; the user's
    /// click): only while a turn runs, and a named call must be a running main-thread
    /// Bash, PowerShell or Agent call. Returns the calls the CLI moved.
    pub async fn background(&self, by: &UserAction, tool_use_id: Option<&str>) -> Result<Vec<String>, CoreError> {
        let proc = self.shared.live_proc()?;
        if !lock(&self.shared.state).turn_running {
            return Err(policy("noTurnRunning", "nothing runs in the foreground"));
        }
        if let Some(id) = tool_use_id
            && (!control::safe_id(id) || !lock(&self.shared.mapper).foreground_call(id))
        {
            return Err(policy("unknownTask", "no foreground call has that id"));
        }
        let request = UserRequest::BackgroundTasks { tool_use_id: tool_use_id.map(str::to_string) };
        let r = self.shared.task_control(&proc, by, request).await?;
        Ok(r.get("backgrounded")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .filter(|s| control::safe_id(s))
            .take(64)
            .map(str::to_string)
            .collect())
    }

    /// Drops a queued message, the bubble's Take back (`cancel_async_message`, the user's
    /// click; [`ChatShared::withdraw_queued`]): only one this chat sent while a turn ran
    /// and no turn answered yet (its `userPrompt` item id); anything else is `notQueued`,
    /// without a write, and so is one the CLI read first. After the receipt the message is
    /// marked (`messagesCancelled {itemIds, reason: "takenBack"}`: the bubble goes).
    pub async fn cancel_queued(&self, by: &UserAction, item_id: &str) -> Result<(), CoreError> {
        let proc = self.shared.live_proc()?;
        self.shared.withdraw_queued(&proc, by, item_id).await?;
        let mut out = vec![actions::withdrawn(&self.id, item_id, "takenBack")];
        {
            let mut st = lock(&self.shared.state);
            self.shared.one_less_waiting(&mut st, &mut out);
        }
        self.shared.publish(out);
        Ok(())
    }

    /// A task's latest output (`session_task_output`): the passive tail of its output file
    /// where one can be read, else `get_task_output`. Agents and workflows have no
    /// output to read (`notAvailable`, without a write); an unknown task is `unknownTask`.
    /// Sooner than the rate allows, the last read comes back (`cached`).
    pub async fn task_output(&self, trigger: OutputTrigger<'_>, task_id: &str) -> Result<TaskOutput, CoreError> {
        if !control::safe_id(task_id) {
            return Err(policy("unknownTask", "no task has that id"));
        }
        let (entry, live) = {
            let m = lock(&self.shared.mapper);
            (m.task(task_id).cloned(), m.task_is_live(task_id))
        };
        if entry.is_none() && !live {
            return Err(policy("unknownTask", "no task has that id"));
        }
        if entry.as_ref().is_some_and(|e| matches!(e.kind, "agent" | "workflow" | "remote")) {
            return Err(not_available("an agent's or a workflow's work shows in the chat, not as output"));
        }
        let ts = now();
        let cached = lock(&self.shared.outputs).get(task_id).cloned();
        if let Some((at, out)) = &cached
            && ts.0 < at.0.saturating_add(TAIL_EVERY_MS)
        {
            return Ok(TaskOutput { cached: true, ..out.clone() });
        }
        // The passive tail: no stdin write.
        let (profile, conversation) = {
            let st = lock(&self.shared.state);
            (st.start.profile.id.clone(), st.vendor.clone())
        };
        let tmp = self.shared.adapter.config.paths.profile_tmp_dir(&profile);
        let named = entry.as_ref().and_then(|e| e.output_file.clone());
        let looked = named.is_none();
        let id = task_id.to_string();
        let file = tokio::task::spawn_blocking(move || {
            output_file(&tmp, named.as_deref(), conversation.as_deref(), &id).map(|p| (tail(&tmp, &p), p))
        })
        .await
        .map_err(|e| CoreError::Io(e.to_string()))?;
        let out = match file {
            Some((Ok(out), path)) => {
                // Found without a name: the next read goes straight to it.
                if looked {
                    lock(&self.shared.mapper).note_output_file(task_id, path.display().to_string());
                }
                out
            }
            Some((Err(e), _)) => return Err(not_available(format!("the output file cannot be read: {e}"))),
            None => {
                let proc = self.shared.live_proc()?;
                let request = ReadRequest::GetTaskOutput { task_id: task_id.to_string() };
                match self
                    .shared
                    .client(&proc)
                    .read(trigger.grant(), request, self.shared.options.chat_control_timeout)
                    .await
                {
                    Ok(v) => {
                        let text = v.get("output").and_then(Value::as_str).unwrap_or("");
                        let (kept, cut) = stream::truncate(text, usize::try_from(MAX_OUTPUT_BYTES).unwrap_or(8192));
                        TaskOutput {
                            text: shown(kept),
                            total_bytes: v.get("total_bytes").and_then(Value::as_u64).unwrap_or(text.len() as u64),
                            truncated: cut || v.get("truncated").and_then(Value::as_bool) == Some(true),
                            source: "cli",
                            cached: false,
                        }
                    }
                    Err(ControlError::TooSoon) => match cached {
                        Some((_, out)) => return Ok(TaskOutput { cached: true, ..out }),
                        None => return Err(policy("tooSoon", "asked again too soon")),
                    },
                    Err(e) => return Err(not_available(stream::clean_text(stream::truncate(&e.to_string(), 500).0))),
                }
            }
        };
        let mut outputs = lock(&self.shared.outputs);
        if outputs.len() >= 256 {
            outputs.clear();
        }
        outputs.insert(task_id.to_string(), (ts, out.clone()));
        Ok(out)
    }

    /// Closes this idle chat to make room for another chat of its account (automatic
    /// eviction): inside the user's own launch or send that met the profile
    /// cap, only while the close predicate holds (checked again here). Closing stdin writes
    /// nothing. The chat gets a note naming the chat it made room for and saying that
    /// approvals given in it will be asked again. Returns whether it closed.
    pub async fn evict(&self, by: &UserAction, for_session: &SessionId, for_title: Option<&str>) -> bool {
        if !self.close_idle(by).await {
            return false;
        }
        let title = for_title.map(|t| stream::clean_text(stream::truncate(t.trim(), 200).0)).filter(|t| !t.is_empty());
        let named = title.as_deref().map_or_else(|| "a new chat".to_string(), |t| format!("\u{201c}{t}\u{201d}"));
        let message = format!("Closed to make room for {named}. Approvals you gave in this chat will be asked again.");
        self.shared.publish(vec![app_event(
            &self.id,
            EventKind::Other("chatEvicted".into()),
            json!({ "forSessionId": for_session, "forTitle": title, "message": message }),
        )]);
        true
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn output_is_plain_text() {
        let raw = "a\u{1b}[32mgreen\u{1b}[0m b\u{1b}]0;title\u{7} c\u{1b}]8;;http://x\u{1b}\\link\u{1b}]8;;\u{1b}\\ d\r\ne\u{9b}1mf\u{202e}g\u{1b}(B";
        assert_eq!(strip_terminal(raw), "agreen b clink d\nefg");
    }

    /// A terminal's colours stay for the view to draw (Vite on Windows colours its lines into the
    /// file); cursor moves, titles, links and the rest go.
    #[test]
    fn output_keeps_its_colours_and_nothing_else() {
        let raw = "a\u{1b}[32mgreen\u{1b}[0m b\u{1b}]0;title\u{7} c\u{1b}]8;;http://x\u{1b}\\link\u{1b}]8;;\u{1b}\\ d\r\ne\u{9b}1mf\u{202e}g\u{1b}(B";
        assert_eq!(terminal_text(raw), "a\u{1b}[32mgreen\u{1b}[0m b clink d\nefg");
        let vite =
            "\u{1b}[32m\u{1b}[1mVITE\u{1b}[22m v8.3.8\u{1b}[39m  \u{1b}[2mready in \u{1b}[0m\u{1b}[1m412\u{1b}[22m";
        assert_eq!(terminal_text(vite), vite);
        let extended = "\u{1b}[38;5;208mo\u{1b}[38:2:1:2:3mk\u{1b}[m";
        assert_eq!(terminal_text(extended), extended);
        // Cursor and screen sequences, private modes, a parameter list no colour has: gone.
        assert_eq!(terminal_text("\u{1b}[2K\u{1b}[1Gx\u{1b}[?25l\u{1b}[5Ay"), "xy");
        assert_eq!(terminal_text(&format!("\u{1b}[{}mz", "1;".repeat(40))), "z");
        // Controls between colours are removed as anywhere else.
        assert_eq!(terminal_text("\u{1b}[31m\u{7}r\u{202e}\u{1b}[0m"), "\u{1b}[31mr\u{1b}[0m");
    }

    /// A tail that was cut starts at its first whole line: no half colour sequence shows.
    #[test]
    fn a_cut_output_starts_at_a_whole_line() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("profile-tmp");
        let tasks = root.join("claude").join("hash1").join("conv-1").join("tasks");
        std::fs::create_dir_all(&tasks).unwrap();
        let line = "\u{1b}[2m19:02:11\u{1b}[22m \u{1b}[36m\u{1b}[1m[vite]\u{1b}[22m\u{1b}[39m hmr update\n";
        std::fs::write(tasks.join("b1.output"), line.repeat(200)).unwrap();
        let found = output_file(&root, None, Some("conv-1"), "b1").unwrap();
        let out = tail(&root, &found).unwrap();
        assert!(out.truncated);
        assert!(out.text.starts_with("\u{1b}[2m19:02:11"), "{:?}", &out.text[..40]);
        assert!(out.text.ends_with(line));
    }

    #[test]
    fn the_output_tail_stays_inside_the_tmp_folder() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("profile-tmp");
        let tasks = root.join("claude").join("hash1").join("conv-1").join("tasks");
        std::fs::create_dir_all(&tasks).unwrap();
        let file = tasks.join("bash_1.output");
        std::fs::write(&file, format!("{}\u{1b}[1mlast line\u{1b}[0m\n", "x".repeat(9000))).unwrap();
        let found = output_file(&root, None, Some("conv-1"), "bash_1").unwrap();
        let out = tail(&root, &found).unwrap();
        assert!(out.truncated && out.total_bytes > MAX_OUTPUT_BYTES);
        assert!(out.text.ends_with("\u{1b}[1mlast line\u{1b}[0m\n"), "{:?}", &out.text[out.text.len() - 20..]);
        assert!(out.text.len() <= MAX_OUTPUT_BYTES as usize);
        // Named by the CLI: only inside the profile's tmp folder.
        assert!(output_file(&root, Some(&file.display().to_string()), None, "bash_1").is_some());
        let outside = tmp.path().join("elsewhere.output");
        std::fs::write(&outside, "secret").unwrap();
        assert!(output_file(&root, Some(&outside.display().to_string()), None, "bash_1").is_none());
        let up = root.join("claude").join("..").join("..").join("elsewhere.output");
        assert!(output_file(&root, Some(&up.display().to_string()), None, "bash_1").is_none());
        // Ids with path characters and unknown tasks find nothing; a task's file is found by its
        // id in another conversation of the account too, or without one.
        assert!(output_file(&root, None, Some("conv-1"), "..\\bash_1").is_none());
        assert!(output_file(&root, None, Some("conv-1"), "bash_2").is_none());
        assert_eq!(output_file(&root, None, Some("conv-2"), "bash_1").as_deref(), Some(found.as_path()));
        assert_eq!(output_file(&root, None, None, "bash_1").as_deref(), Some(found.as_path()));
    }

    /// The cause of "No output yet" while a command printed for minutes: the CLI makes one
    /// folder under `<tmp>\claude\` per folder a chat of the account ran in (b3, d1 and d3 each
    /// have their own) and keeps them, and the file of a running command was looked for in
    /// the first 64 only. Past them it is found, and so is one in another conversation.
    #[test]
    fn a_running_commands_file_is_found_past_many_project_folders() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("profile-tmp");
        for i in 0..100 {
            std::fs::create_dir_all(root.join("claude").join(format!("{i:016x}")).join("conv-old").join("tasks"))
                .unwrap();
        }
        let ours = root.join("claude").join("ffffffffffffffff");
        let tasks = ours.join("conv-1").join("tasks");
        std::fs::create_dir_all(&tasks).unwrap();
        std::fs::write(tasks.join("bnqpy9t09.output"), "  VITE v8.3.8  ready in 412 ms\n").unwrap();
        let found = output_file(&root, None, Some("conv-1"), "bnqpy9t09").expect("past the first 64 folders");
        assert_eq!(tail(&root, &found).unwrap().text, "  VITE v8.3.8  ready in 412 ms\n");
        // Written under another conversation than the chat's.
        let other = ours.join("conv-agent").join("tasks");
        std::fs::create_dir_all(&other).unwrap();
        std::fs::write(other.join("b2.output"), "ok\n").unwrap();
        assert!(output_file(&root, None, Some("conv-1"), "b2").is_some());
    }

    /// `mklink /J` on Windows, a symbolic link elsewhere; false where the machine does not allow
    /// it (the test then has nothing to check).
    fn junction(link: &Path, target: &Path) -> bool {
        #[cfg(windows)]
        {
            std::process::Command::new("cmd")
                .args(["/C", "mklink", "/J"])
                .arg(link)
                .arg(target)
                .output()
                .map(|o| o.status.success())
                .unwrap_or(false)
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(target, link).is_ok()
        }
    }

    #[test]
    fn a_junction_on_the_way_is_never_followed() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("profile-tmp");
        let target = tmp.path().join("target").join("conv-1").join("tasks");
        std::fs::create_dir_all(&target).unwrap();
        std::fs::write(target.join("bash_1.output"), "outside").unwrap();
        std::fs::create_dir_all(root.join("claude")).unwrap();
        if !junction(&root.join("claude").join("hash1"), &tmp.path().join("target")) {
            return;
        }
        assert!(output_file(&root, None, Some("conv-1"), "bash_1").is_none(), "the junction leads outside");
    }

    /// The hostile case of the review: an agent replaces its output file with a hard link to
    /// another account's credentials. A hard link has no reparse attribute and canonicalizes to
    /// its own name, so only the open handle can tell; nothing of it is read.
    #[test]
    fn a_hard_link_at_the_output_name_is_never_read() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("profile-tmp");
        let tasks = root.join("claude").join("hash1").join("conv-1").join("tasks");
        std::fs::create_dir_all(&tasks).unwrap();
        let credentials = tmp.path().join("other").join(".credentials.json");
        std::fs::create_dir_all(credentials.parent().unwrap()).unwrap();
        std::fs::write(&credentials, r#"{"claudeAiOauth":{"accessToken":"sk-ant-oat01-secret"}}"#).unwrap();
        let output = tasks.join("bash_1.output");
        std::fs::hard_link(&credentials, &output).unwrap();
        let found = output_file(&root, None, Some("conv-1"), "bash_1").expect("the name passes the look");
        let refused = tail(&root, &found).unwrap_err();
        assert_eq!(refused.kind(), std::io::ErrorKind::PermissionDenied, "{refused}");
    }

    /// A folder on the way swapped for a junction after [`output_file`] looked: the open handle
    /// lies outside the account's temporary folder, so the read is refused.
    #[test]
    fn a_junction_swapped_in_after_the_look_is_caught_by_the_open_handle() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("profile-tmp");
        let project = root.join("claude").join("hash1");
        let tasks = project.join("conv-1").join("tasks");
        std::fs::create_dir_all(&tasks).unwrap();
        std::fs::write(tasks.join("bash_1.output"), "the agent's own output").unwrap();
        let found = output_file(&root, None, Some("conv-1"), "bash_1").unwrap();
        let outside = tmp.path().join("outside").join("conv-1").join("tasks");
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("bash_1.output"), "not the agent's").unwrap();
        std::fs::rename(&project, root.join("claude").join("moved")).unwrap();
        if !junction(&project, &tmp.path().join("outside")) {
            return;
        }
        let refused = tail(&root, &found).unwrap_err();
        assert_eq!(refused.kind(), std::io::ErrorKind::PermissionDenied, "{refused}");
    }

    #[test]
    fn secret_shaped_words_in_the_output_are_masked() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("profile-tmp");
        let tasks = root.join("claude").join("hash1").join("conv-1").join("tasks");
        std::fs::create_dir_all(&tasks).unwrap();
        std::fs::write(tasks.join("bash_1.output"), "token sk-ant-api03-abcdef done\n").unwrap();
        let found = output_file(&root, None, Some("conv-1"), "bash_1").unwrap();
        let out = tail(&root, &found).unwrap();
        assert!(!out.text.contains("abcdef") && out.text.contains("[redacted]"), "{}", out.text);
    }
}
