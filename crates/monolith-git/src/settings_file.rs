//! Writing into a repository's own settings, and taking it back out.
//!
//! The user's git edits a copy, key by key; the result takes the file's place at once, under
//! git's own lock (`config.lock`), and only while the file is what it was when it was read. So
//! git never sees half of a change, nobody else's change is lost, and a lock that is in the way
//! is another git's.
//!
//! What was there before is kept per key ([`Written`]): its values, and the text they stood on
//! with its spacing and comments. An undo gives a key back only while it still has the values
//! Monolith wrote; everything else in the file stays as it is. Whatever was planned is read back
//! by git and compared before it takes the file's place.

use std::fs;
use std::io::{self, Write as _};
use std::ops::Range;
use std::path::{Path, PathBuf};
use std::time::Duration;

use monolith_core::{KeyLines, KeyValues, Written};

use crate::config::same_key;
use crate::errors::GitError;
use crate::identity::ProcessIdentity;
use crate::invocation::Kind;
use crate::reach;
use crate::run::{Git, RunOut, RunSpec};

/// The largest settings file that is edited.
const MAX_FILE: u64 = 4 << 20;
/// The longest text that is kept of a key, and how many places it is looked for in.
const MAX_LINES: usize = 4 << 10;
const MAX_PLACES: usize = 8;
/// How long one edit of the copy may take.
const EDIT_LIMIT: Duration = Duration::from_secs(30);
/// How often the lock of another git is waited for, and how long in all.
const LOCK_TRIES: u32 = 3;
const LOCK_PAUSE: Duration = Duration::from_millis(250);
/// The same for a file that is open elsewhere when it is replaced.
const REPLACE_TRIES: u32 = 10;
const REPLACE_PAUSE: Duration = Duration::from_millis(50);

/// Why a repository's settings were not written.
#[derive(Debug, thiserror::Error)]
pub enum SettingsError {
    /// Another program holds git's lock on the settings, or keeps changing them.
    #[error("another program is changing the repository's settings")]
    Locked,
    #[error("the repository's settings cannot be written")]
    ReadOnly,
    /// There is no such repository any more.
    #[error("the repository is gone")]
    Gone,
    /// The file is another one than the one the change was planned for.
    #[error("the repository's settings changed")]
    Changed,
    #[error(transparent)]
    Git(#[from] GitError),
}

impl SettingsError {
    /// A stable code for the UI.
    pub fn code(&self) -> &'static str {
        match self {
            SettingsError::Locked | SettingsError::Changed => "configLocked",
            SettingsError::ReadOnly => "configReadOnly",
            SettingsError::Gone => "gone",
            SettingsError::Git(e) => e.code(),
        }
    }
}

/// What a copy that is edited is called.
const DRAFT: &str = "settings-";

/// Deletes the copies the end of the app left in `scratch`.
pub fn sweep_drafts(scratch: &Path) {
    let Ok(entries) = fs::read_dir(scratch) else { return };
    for entry in entries.flatten() {
        let plain = entry.file_type().is_ok_and(|t| t.is_file());
        if plain && entry.file_name().to_string_lossy().starts_with(DRAFT) {
            let _ = fs::remove_file(entry.path());
        }
    }
}

/// The entries of one settings file.
#[derive(Debug, Default, PartialEq, Eq)]
struct Entries(Vec<(String, Option<String>)>);

impl Entries {
    /// `git config --file <f> --null --list`.
    fn parse(bytes: &[u8]) -> Entries {
        let entries = bytes.split(|b| *b == 0).filter(|e| !e.is_empty()).map(|e| {
            let text = String::from_utf8_lossy(e).into_owned();
            match text.split_once('\n') {
                Some((key, value)) => (key.to_string(), Some(value.to_string())),
                None => (text, None),
            }
        });
        Entries(entries.collect())
    }

    /// Every value of a key, in order. A key without one means `true`.
    fn values(&self, key: &str) -> Vec<String> {
        let of_key = self.0.iter().filter(|(k, _)| same_key(k, key));
        of_key.map(|(_, v)| v.clone().unwrap_or_else(|| "true".to_string())).collect()
    }

    /// The entries of every key but `keys`.
    fn others(&self, keys: &[String]) -> Vec<&(String, Option<String>)> {
        self.0.iter().filter(|(k, _)| !keys.iter().any(|key| same_key(k, key))).collect()
    }
}

/// The values kept for a key.
fn of<'a>(list: &'a [KeyValues], key: &str) -> Option<&'a KeyValues> {
    list.iter().find(|k| same_key(&k.key, key))
}

/// The parts of two texts that differ, as whole lines. A text that only got longer or shorter
/// differs where a line begins, if it can be seen that way.
fn changed_lines(old: &[u8], new: &[u8]) -> (Range<usize>, Range<usize>) {
    if old.len() > new.len() {
        let (new, old) = changed_lines(new, old);
        return (old, new);
    }
    let head = old.iter().zip(new).take_while(|(a, b)| a == b).count();
    let starts_line = |at: usize| at == 0 || old[at - 1] == b'\n';
    // Only something new in between.
    let more = new.len() - old.len();
    let between = |at: usize| old[at..] == new[at + more..];
    if between(head) {
        let at = (0..=head).rev().take_while(|at| between(*at)).find(|at| starts_line(*at)).unwrap_or(head);
        return (at..at, at..at + more);
    }
    let rest = old.len() - head;
    let tail = old.iter().rev().zip(new.iter().rev()).take(rest).take_while(|(a, b)| a == b).count();
    let start = (0..=head).rev().find(|at| starts_line(*at)).unwrap_or(0);
    let end_of = |text: &[u8]| {
        let end = text.len() - tail;
        if end > start && text[end - 1] == b'\n' {
            return end;
        }
        text[end..].iter().position(|b| *b == b'\n').map_or(text.len(), |at| end + at + 1)
    };
    (start..end_of(old), start..end_of(new))
}

/// Where `part` is in `text`, the last place first.
fn places(text: &[u8], part: &[u8]) -> Vec<usize> {
    if part.is_empty() || part.len() > text.len() {
        return Vec::new();
    }
    (0..=text.len() - part.len()).rev().filter(|at| text[*at..].starts_with(part)).take(MAX_PLACES).collect()
}

/// Lines that may be kept.
fn kept_lines(bytes: &[u8]) -> Option<Vec<u8>> {
    (bytes.len() <= MAX_LINES).then(|| bytes.to_vec())
}

/// Values git has in other bytes than these: only the lines they stood on give them back.
fn unknown(values: &[String]) -> bool {
    values.iter().any(|v| v.contains('\u{fffd}'))
}

fn no_way_back() -> GitError {
    GitError::Invalid("a setting in an unknown encoding could not be given back".into())
}

/// A copy of the settings file that git edits.
struct Draft<'a> {
    git: &'a Git,
    file: PathBuf,
    content: Vec<u8>,
}

impl<'a> Draft<'a> {
    fn new(git: &'a Git, scratch: &Path, content: Vec<u8>) -> Result<Draft<'a>, GitError> {
        let mut random = [0u8; 8];
        getrandom::fill(&mut random).map_err(|e| io::Error::other(e.to_string()))?;
        let name: String = random.iter().map(|b| format!("{b:02x}")).collect();
        let file = scratch.join(format!("{DRAFT}{name}"));
        let mut out = fs::OpenOptions::new().write(true).create_new(true).open(&file)?;
        let draft = Draft { git, file, content };
        out.write_all(&draft.content)?;
        Ok(draft)
    }

    fn run(&self, args: &[&str]) -> Result<RunOut, GitError> {
        let dir = self.file.parent().unwrap_or(&self.file);
        let file = self.file.to_string_lossy();
        let mut all = vec!["config", "--file", file.as_ref()];
        all.extend(args);
        let invocation = self.git.invocation(dir, &all, Kind::Write, &ProcessIdentity::none());
        self.git.execute(RunSpec::new(invocation, Kind::Write).limit(EDIT_LIMIT))
    }

    fn entries(&self) -> Result<Entries, GitError> {
        Ok(Entries::parse(&self.run(&["--null", "--list"])?.ok()?.stdout))
    }

    /// Lets git change the copy.
    fn edit(&mut self, args: &[&str]) -> Result<(), GitError> {
        let out = self.run(args)?;
        // Exit 5: the key to take out is not there.
        if !(out.success() || out.code == Some(5) && args.first() == Some(&"--unset-all")) {
            return Err(out.failure());
        }
        self.content = fs::read(&self.file)?;
        Ok(())
    }

    fn put(&mut self, content: Vec<u8>) -> Result<(), GitError> {
        fs::write(&self.file, &content)?;
        self.content = content;
        Ok(())
    }

    /// Gives a key exactly these values.
    fn set(&mut self, key: &str, values: &[String]) -> Result<(), GitError> {
        match values {
            [] => self.edit(&["--unset-all", key]),
            [first, more @ ..] => {
                self.edit(&["--replace-all", key, first])?;
                more.iter().try_for_each(|value| self.edit(&["--add", key, value]))
            }
        }
    }

    /// [`Draft::set`] for a key that has `was` now; the lines it stood on and stands on.
    fn write(&mut self, key: &str, values: &[String], was: &[String]) -> Result<Option<KeyLines>, GitError> {
        let before = self.content.clone();
        self.set(key, values)?;
        // Several values may stand apart, with something else between them.
        if was.len() > 1 {
            return Ok(None);
        }
        let (old, new) = changed_lines(&before, &self.content);
        let lines = kept_lines(&before[old]).zip(kept_lines(&self.content[new]));
        Ok(lines.map(|(old, new)| KeyLines { key: key.to_string(), old, new }))
    }

    /// [`Draft::write`] for a key Monolith wrote before: `lines` are from what was there first.
    fn rewrite(&mut self, values: &[String], lines: &KeyLines) -> Result<Option<KeyLines>, GitError> {
        let before = self.content.clone();
        self.set(&lines.key, values)?;
        let (old, new) = changed_lines(&before, &self.content);
        let around = |at: &usize| *at <= old.start && old.end <= at + lines.new.len();
        let Some(at) = places(&before, &lines.new).into_iter().find(around) else { return Ok(None) };
        let now = [&before[at..old.start], &self.content[new], &before[old.end..at + lines.new.len()]].concat();
        Ok(kept_lines(&now).map(|new| KeyLines { new, ..lines.clone() }))
    }

    /// Gives a key back what it had: the text it stood on where that is it, else its values.
    fn restore(&mut self, key: &str, previous: &[String], lines: Option<&KeyLines>) -> Result<(), GitError> {
        let now = self.entries()?;
        if now.values(key) == previous {
            return Ok(());
        }
        let only = [key.to_string()];
        if let Some(lines) = lines {
            let before = self.content.clone();
            for at in places(&before, &lines.new) {
                let after = &before[at + lines.new.len()..];
                self.put([&before[..at], &lines.old, after].concat())?;
                let there = self.entries();
                if there.is_ok_and(|t| t.values(key) == previous && t.others(&only) == now.others(&only)) {
                    return Ok(());
                }
            }
            self.put(before)?;
        }
        if unknown(previous) {
            return Err(no_way_back());
        }
        self.set(key, previous)
    }
}

impl Drop for Draft<'_> {
    fn drop(&mut self) {
        // It may hold addresses of the repository.
        let _ = fs::remove_file(&self.file);
        let mut lock = self.file.clone().into_os_string();
        lock.push(".lock");
        let _ = fs::remove_file(lock);
    }
}

/// A change of a repository's settings, ready to be made.
#[derive(Debug)]
pub struct SettingsEdit {
    file: PathBuf,
    /// As it was read; `None`: there is none.
    seen: Option<Vec<u8>>,
    result: Vec<u8>,
    /// What Monolith has in the file afterwards.
    pub written: Written,
    /// The keys something else changed: they stay as they are.
    pub kept: Vec<String>,
}

/// The settings file of a repository and what is in it.
fn read(common_dir: &Path) -> Result<(PathBuf, Option<Vec<u8>>), SettingsError> {
    // Somebody may have put a link to another computer there since.
    if reach::follow(common_dir, common_dir).is_none_or(|dir| !dir.is_dir()) {
        return Err(SettingsError::Gone);
    }
    let file = common_dir.join("config");
    match fs::symlink_metadata(&file) {
        // Whatever it leads to is not the repository's own.
        Ok(meta) if !meta.is_file() || meta.len() > MAX_FILE => Err(SettingsError::ReadOnly),
        Ok(_) => match fs::read(&file) {
            Ok(bytes) => Ok((file, Some(bytes))),
            Err(_) => Err(SettingsError::ReadOnly),
        },
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok((file, None)),
        Err(_) => Err(SettingsError::ReadOnly),
    }
}

/// Which of two states a file is in that was being written when the app ended: the one more of it
/// agrees with. `values`: what it has for a key.
pub(crate) fn now_written<'a>(
    values: &dyn Fn(&str) -> Vec<String>,
    written: &'a Written,
    next: Option<&'a Written>,
) -> &'a Written {
    let agrees =
        |w: &Written| -> i64 { w.applied.iter().map(|k| if values(&k.key) == k.values { 1 } else { -1 }).sum() };
    match next {
        Some(next) if agrees(next) >= agrees(written) => next,
        _ => written,
    }
}

impl Git {
    /// Plans to give the repository with this common git folder exactly the keys of `desired`,
    /// and to give back those Monolith wrote earlier and does not want any more. `next`: what was
    /// being written when the app ended. The copy that is edited lies in `scratch`.
    pub fn plan_settings(
        &self,
        common_dir: &Path,
        scratch: &Path,
        desired: &[KeyValues],
        written: &Written,
        next: Option<&Written>,
    ) -> Result<SettingsEdit, SettingsError> {
        let (file, seen) = read(common_dir)?;
        let content = seen.clone().unwrap_or_default();
        let mut draft = Draft::new(self, scratch, content.clone())?;
        let now = draft.entries()?;
        let was = now_written(&|key| now.values(key), written, next);
        let mut out = Written::default();
        let lines_of = |key: &str| was.lines.iter().find(|l| same_key(&l.key, key));
        // What Monolith wrote and does not want any more, the last first.
        for old in was.applied.iter().rev().filter(|k| of(desired, &k.key).is_none()) {
            if now.values(&old.key) == old.values {
                let previous = of(&was.previous, &old.key).map(|p| p.values.clone()).unwrap_or_default();
                draft.restore(&old.key, &previous, lines_of(&old.key))?;
            }
        }
        for want in desired {
            let values = now.values(&want.key);
            let ours = of(&was.applied, &want.key).is_some_and(|k| k.values == values);
            let first = lines_of(&want.key).filter(|_| ours);
            let previous = match of(&was.previous, &want.key) {
                Some(p) if ours => p.values.clone(),
                _ => values.clone(),
            };
            let lines = match first {
                _ if values == want.values => first.cloned(),
                Some(lines) => draft.rewrite(&want.values, lines)?,
                None if ours => {
                    draft.set(&want.key, &want.values)?;
                    None
                }
                None => draft.write(&want.key, &want.values, &values)?,
            };
            if lines.is_none() && unknown(&previous) && values != want.values {
                return Err(no_way_back().into());
            }
            out.lines.extend(lines);
            out.previous.push(KeyValues { key: want.key.clone(), values: previous });
            out.applied.push(want.clone());
        }
        let keys: Vec<String> = desired.iter().chain(&was.applied).map(|k| k.key.clone()).collect();
        let result = draft.entries()?;
        if desired.iter().any(|k| result.values(&k.key) != k.values) || result.others(&keys) != now.others(&keys) {
            return Err(GitError::Invalid("git did not write the settings as they were asked for".into()).into());
        }
        Ok(SettingsEdit { file, seen, result: draft.content.clone(), written: out, kept: Vec::new() })
    }

    /// Plans to give back everything Monolith wrote. A key something else changed stays.
    pub fn plan_undo(
        &self,
        common_dir: &Path,
        scratch: &Path,
        written: &Written,
        next: Option<&Written>,
    ) -> Result<SettingsEdit, SettingsError> {
        let (file, seen) = read(common_dir)?;
        let content = seen.clone().unwrap_or_default();
        let mut draft = Draft::new(self, scratch, content.clone())?;
        let now = draft.entries()?;
        let was = now_written(&|key| now.values(key), written, next);
        let previous_of = |key: &str| of(&was.previous, key).map(|p| p.values.clone()).unwrap_or_default();
        let (ours, others): (Vec<&KeyValues>, Vec<&KeyValues>) =
            was.applied.iter().partition(|k| now.values(&k.key) == k.values);
        let kept = others.into_iter().filter(|k| now.values(&k.key) != previous_of(&k.key));
        let kept: Vec<String> = kept.map(|k| k.key.clone()).collect();
        let keys: Vec<String> = ours.iter().map(|k| k.key.clone()).collect();
        for k in ours.iter().rev() {
            let lines = was.lines.iter().find(|l| same_key(&l.key, &k.key));
            draft.restore(&k.key, &previous_of(&k.key), lines)?;
        }
        let result = draft.entries()?;
        let right = ours.iter().all(|k| result.values(&k.key) == previous_of(&k.key));
        if !right || result.others(&keys) != now.others(&keys) {
            return Err(GitError::Invalid("git did not give the settings back as they were".into()).into());
        }
        Ok(SettingsEdit { file, seen, result: draft.content.clone(), written: Written::default(), kept })
    }
}

impl SettingsEdit {
    /// The file becomes another one.
    pub fn changes(&self) -> bool {
        self.seen.as_ref().is_none_or(|seen| *seen != self.result) && !(self.seen.is_none() && self.result.is_empty())
    }

    /// Makes the change. Nothing is written when the file changed meanwhile.
    pub fn commit(&self) -> Result<(), SettingsError> {
        if !self.changes() {
            return Ok(());
        }
        if fs::metadata(&self.file).is_ok_and(|m| m.permissions().readonly()) {
            return Err(SettingsError::ReadOnly);
        }
        let mut lock = self.file.clone().into_os_string();
        lock.push(".lock");
        let held = Lock::take(PathBuf::from(lock))?;
        let now = match fs::read(&self.file) {
            Ok(bytes) => Some(bytes),
            Err(e) if e.kind() == io::ErrorKind::NotFound => None,
            Err(_) => return Err(SettingsError::ReadOnly),
        };
        if now != self.seen {
            return Err(SettingsError::Changed);
        }
        held.replace(&self.file, &self.result)
    }
}

/// Git's lock on a settings file.
struct Lock {
    path: PathBuf,
    file: Option<fs::File>,
}

impl Lock {
    fn take(path: PathBuf) -> Result<Lock, SettingsError> {
        let mut left = LOCK_TRIES;
        loop {
            left -= 1;
            match fs::OpenOptions::new().write(true).create_new(true).open(&path) {
                Ok(file) => return Ok(Lock { path, file: Some(file) }),
                // A lock that is just being given up answers "access denied".
                Err(_) if left > 0 => std::thread::sleep(LOCK_PAUSE),
                Err(e) if e.kind() == io::ErrorKind::AlreadyExists => return Err(SettingsError::Locked),
                Err(e) if e.kind() == io::ErrorKind::NotFound => return Err(SettingsError::Gone),
                Err(_) => return Err(SettingsError::ReadOnly),
            }
        }
    }

    /// Puts `content` in the place of `target`.
    fn replace(mut self, target: &Path, content: &[u8]) -> Result<(), SettingsError> {
        let Some(mut file) = self.file.take() else { return Err(SettingsError::ReadOnly) };
        if file.write_all(content).and_then(|()| file.sync_all()).is_err() {
            return Err(SettingsError::ReadOnly);
        }
        drop(file);
        let mut left = REPLACE_TRIES;
        loop {
            left -= 1;
            match fs::rename(&self.path, target) {
                Ok(()) => {
                    // The lock is the file now.
                    self.path = PathBuf::new();
                    return Ok(());
                }
                Err(_) if left > 0 => std::thread::sleep(REPLACE_PAUSE),
                Err(_) => return Err(SettingsError::Locked),
            }
        }
    }
}

impl Drop for Lock {
    fn drop(&mut self) {
        drop(self.file.take());
        if !self.path.as_os_str().is_empty() {
            let _ = fs::remove_file(&self.path);
        }
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::panic)]

    use super::*;
    use crate::testing::{git, git_ok, init_repo};

    fn keys(list: &[(&str, &[&str])]) -> Vec<KeyValues> {
        let values = |v: &[&str]| v.iter().map(|s| (*s).to_string()).collect();
        list.iter().map(|(k, v)| KeyValues { key: (*k).to_string(), values: values(v) }).collect()
    }

    /// A repository whose settings end with `more`, and a folder for the copies.
    struct Bench {
        tmp: tempfile::TempDir,
        git: Git,
        common: PathBuf,
        scratch: PathBuf,
    }

    impl Bench {
        fn new(more: &str) -> Option<Bench> {
            let git = git()?;
            let tmp = crate::testing::tempdir();
            let repo = init_repo(&git, &tmp.path().join("repo"));
            let common = repo.join(".git");
            let mut text = fs::read_to_string(common.join("config")).unwrap();
            text.push_str(more);
            fs::write(common.join("config"), text).unwrap();
            let scratch = tmp.path().join("scratch");
            fs::create_dir(&scratch).unwrap();
            Some(Bench { tmp, git, common, scratch })
        }

        fn bytes(&self) -> Vec<u8> {
            fs::read(self.common.join("config")).unwrap()
        }

        fn text(&self) -> String {
            String::from_utf8(self.bytes()).unwrap()
        }

        fn repo(&self) -> PathBuf {
            self.tmp.path().join("repo")
        }

        fn plan(&self, desired: &[KeyValues], written: &Written) -> Result<SettingsEdit, SettingsError> {
            self.git.plan_settings(&self.common, &self.scratch, desired, written, None)
        }

        fn apply(&self, desired: &[KeyValues], written: &Written) -> Written {
            let edit = self.plan(desired, written).unwrap();
            edit.commit().unwrap();
            assert!(fs::read_dir(&self.scratch).unwrap().next().is_none(), "no copy stays");
            edit.written
        }

        fn undo(&self, written: &Written) -> Vec<String> {
            let edit = self.git.plan_undo(&self.common, &self.scratch, written, None).unwrap();
            edit.commit().unwrap();
            edit.kept
        }

        fn get(&self, key: &str) -> Vec<String> {
            let out = self.git.run(&self.repo(), &["config", "--local", "--get-all", key], Kind::Read).unwrap();
            String::from_utf8_lossy(&out.stdout).lines().map(str::to_string).collect()
        }
    }

    const PROFILE: &[(&str, &[&str])] = &[
        ("user.name", &["-Sam # \"O'Hara\""]),
        ("user.email", &["sam@example.com"]),
        ("commit.gpgsign", &["false"]),
        ("credential.namespace", &["monolith-x"]),
        ("credential.https://git.example.com.helper", &["", "manager"]),
        ("core.sshCommand", &["ssh -i ~/.ssh/id -o IdentitiesOnly=yes"]),
    ];

    #[test]
    fn an_undo_gives_back_the_same_bytes() {
        // New sections; the user's own values with comments, odd spacing, a comment in the
        // section, a key of several values, upper case and quotes.
        for more in [
            "",
            "[user]\n\tname = Old Name ; mine\n  email=old@example.com # home\n# the end\n",
            "# top\n[user]\n\t# who I am\n[commit]\n\tgpgsign\n[remote \"origin\"]\n\turl = https://h/x\n",
            "[USER]\r\n\tName = \"A B\"\r\n[credential \"https://git.example.com\"]\r\n\thelper = store\r\n",
            "[core]\n\tsshCommand = \"plink -x\"   # old\n[alias]\n\tst = status",
            "[user]\n\tname = \"a\\tb\\\n c\" ; two lines\n\temail = x@y\n\n\n[x]\n\ty = z\n",
            "[user] name = \"on the line\" ; of its section\n[commit]\n[credential]\n; nothing here\n",
            "[user]\n[user]\n\tname = Sam\n[author]\n\tname = Sam\n\temail = sam@example.com\n",
        ] {
            let Some(b) = Bench::new(more) else { return };
            let before = b.bytes();
            let written = b.apply(&keys(PROFILE), &Written::default());
            assert_eq!(b.get("user.name"), ["-Sam # \"O'Hara\""], "{more:?}");
            assert_eq!(b.get("user.email"), ["sam@example.com"]);
            assert_eq!(b.get("credential.https://git.example.com.helper"), ["", "manager"]);
            assert_ne!(b.bytes(), before);
            assert!(b.undo(&written).is_empty());
            assert_eq!(b.text(), String::from_utf8(before).unwrap(), "{more:?}");
        }
    }

    #[test]
    fn what_is_in_no_known_encoding_comes_back_as_it_was() {
        let Some(b) = Bench::new("") else { return };
        let config = b.common.join("config");
        let before = [&b.bytes()[..], b"[user]\n\tname = Jos\xe9 ; her\xe9\n[extra]\n\tx = \xff\n"].concat();
        fs::write(&config, &before).unwrap();
        let written = b.apply(&keys(PROFILE), &Written::default());
        assert_eq!(b.get("user.name"), ["-Sam # \"O'Hara\""]);
        let mut other = keys(PROFILE);
        other[0].values = vec!["Ann".into()];
        let written = b.apply(&other, &written);
        assert!(b.undo(&written).is_empty());
        assert_eq!(b.bytes(), before);
        // Without the lines there is no way back, so it is not written over, and not given back
        // as something else.
        fs::write(&config, [&before[..], b"[user]\n\tname = Andr\xe9\n"].concat()).unwrap();
        let before = b.bytes();
        assert!(b.plan(&keys(PROFILE), &Written::default()).is_err());
        assert_eq!(b.bytes(), before);
        fs::write(&config, b"[user]\n\tname = Jos\xe9\n").unwrap();
        let written = b.apply(&keys(PROFILE), &Written::default());
        let again = b.bytes().iter().map(|c| if *c == b'\t' { b' ' } else { *c }).collect::<Vec<u8>>();
        fs::write(&config, &again).unwrap();
        assert!(b.git.plan_undo(&b.common, &b.scratch, &written, None).is_err());
        assert_eq!(b.bytes(), again);
    }

    #[test]
    fn what_is_there_already_is_not_written_again() {
        let Some(b) = Bench::new("[user]\n  name=Sam # me\n\temail = sam@example.com\n") else { return };
        let before = b.bytes();
        let same = keys(&[("user.name", &["Sam"]), ("user.email", &["sam@example.com"])]);
        let edit = b.plan(&same, &Written::default()).unwrap();
        assert!(!edit.changes());
        edit.commit().unwrap();
        assert_eq!(b.bytes(), before);
        assert_eq!(edit.written.applied, same);
        assert!(b.undo(&edit.written).is_empty());
        assert_eq!(b.bytes(), before);
    }

    #[test]
    fn another_profile_keeps_what_was_there_first() {
        let Some(b) = Bench::new("[user]\n\temail = first@example.com # first\n[remote \"o\"]\n\turl = x\n") else {
            return;
        };
        let before = b.bytes();
        let one =
            b.apply(&keys(&[("user.email", &["one@example.com"]), ("commit.gpgsign", &["true"])]), &Written::default());
        let two = b.apply(&keys(&[("user.email", &["two@example.com"]), ("user.name", &["Two"])]), &one);
        assert_eq!(b.get("user.email"), ["two@example.com"]);
        assert!(b.get("commit.gpgsign").is_empty(), "the first profile's key went");
        assert_eq!(of(&two.previous, "user.email").unwrap().values, ["first@example.com"]);
        assert!(b.undo(&two).is_empty());
        assert_eq!(b.bytes(), before);
    }

    #[test]
    fn several_values_come_back_in_their_order() {
        let Some(b) = Bench::new("[user]\n\tname = A\n[x]\n\ty = 1\n[user]\n\tname = B\n") else { return };
        let written = b.apply(&keys(&[("user.name", &["Sam"])]), &Written::default());
        assert_eq!(b.get("user.name"), ["Sam"]);
        assert!(b.undo(&written).is_empty());
        assert_eq!(b.get("user.name"), ["A", "B"]);
        assert_eq!(b.get("x.y"), ["1"]);
    }

    #[test]
    fn what_something_else_changed_stays_and_is_named() {
        let Some(b) = Bench::new("[user]\n\temail = old@example.com # kept\n") else { return };
        let written = b.apply(&keys(PROFILE), &Written::default());
        git_ok(&b.git, &b.repo(), &["config", "user.name", "Somebody"]);
        git_ok(&b.git, &b.repo(), &["config", "branch.main.remote", "origin"]);
        git_ok(&b.git, &b.repo(), &["config", "--unset-all", "credential.namespace"]);
        assert_eq!(b.undo(&written), ["user.name"], "what is gone already is not kept");
        assert_eq!(b.get("user.name"), ["Somebody"]);
        assert!(b.text().contains("\temail = old@example.com # kept\n"), "{}", b.text());
        assert!(b.get("core.sshCommand").is_empty() && b.get("credential.namespace").is_empty());
        assert_eq!(b.get("branch.main.remote"), ["origin"]);
        // Written again, the other's value is what was there before.
        let written = b.apply(&keys(&[("user.name", &["Sam"])]), &written);
        assert_eq!(of(&written.previous, "user.name").unwrap().values, ["Somebody"]);
    }

    #[test]
    fn a_write_that_the_end_of_the_app_cut_off_is_taken_up() {
        let Some(b) = Bench::new("[user]\n\temail = old@example.com # x\n") else { return };
        let before = b.bytes();
        let one = b.apply(&keys(&[("user.email", &["one@example.com"])]), &Written::default());
        // Planned, kept as being written, and not made.
        let edit = b.plan(&keys(&[("user.email", &["two@example.com"])]), &one).unwrap();
        let undone = b.git.plan_undo(&b.common, &b.scratch, &one, Some(&edit.written)).unwrap();
        assert_eq!(undone.result, before);
        // The same when it was made.
        edit.commit().unwrap();
        let undone = b.git.plan_undo(&b.common, &b.scratch, &one, Some(&edit.written)).unwrap();
        assert_eq!((undone.result, undone.kept.len()), (before, 0));
        let again =
            b.git.plan_settings(&b.common, &b.scratch, &keys(&[("user.name", &["N"])]), &one, Some(&edit.written));
        let again = again.unwrap();
        assert!(String::from_utf8(again.result).unwrap().contains("old@example.com # x"));
    }

    #[test]
    fn of_two_states_the_file_says_which_it_is_in() {
        let state = |list: &[(&str, &[&str])]| Written { applied: keys(list), ..Written::default() };
        let of = |now: &[(&str, &[&str])], written: &Written, next: &Written| {
            let now = keys(now);
            let values = |key: &str| of(&now, key).map(|k| k.values.clone()).unwrap_or_default();
            now_written(&values, written, Some(next)) == next
        };
        let (none, a, ab, ac) = (
            state(&[]),
            state(&[("a.x", &["1"])]),
            state(&[("a.x", &["1"]), ("b.x", &["2"])]),
            state(&[("a.x", &["1"]), ("c.x", &["3"])]),
        );
        // Nothing wanted any more: the keys are still there, or gone.
        assert!(!of(&[("a.x", &["1"]), ("b.x", &["2"])], &ab, &none));
        assert!(of(&[], &ab, &none));
        assert!(!of(&[("a.x", &["1"]), ("b.x", &["2"])], &ab, &a));
        assert!(of(&[("a.x", &["1"])], &ab, &a));
        assert!(!of(&[("a.x", &["1"])], &a, &ab));
        assert!(of(&[("a.x", &["1"]), ("b.x", &["2"])], &a, &ab));
        assert!(!of(&[("a.x", &["1"]), ("b.x", &["2"])], &ab, &ac));
        assert!(of(&[("a.x", &["1"]), ("c.x", &["3"])], &ab, &ac));
        assert!(!of(&[("a.x", &["0"])], &none, &ab), "the first write was not made");
        assert!(of(&[("a.x", &["1"]), ("b.x", &["9"])], &none, &ab), "it was, and somebody changed one");
    }

    #[test]
    fn a_locked_a_read_only_and_a_changed_file_are_left_alone() {
        let Some(b) = Bench::new("") else { return };
        let before = b.bytes();
        let edit = b.plan(&keys(PROFILE), &Written::default()).unwrap();
        let lock = b.common.join("config.lock");
        fs::write(&lock, "theirs").unwrap();
        assert!(matches!(edit.commit(), Err(SettingsError::Locked)));
        assert_eq!(fs::read_to_string(&lock).unwrap(), "theirs", "another's lock stays");
        fs::remove_file(&lock).unwrap();
        let file = b.common.join("config");
        let mut rights = fs::metadata(&file).unwrap().permissions();
        rights.set_readonly(true);
        fs::set_permissions(&file, rights.clone()).unwrap();
        assert!(matches!(edit.commit(), Err(SettingsError::ReadOnly)));
        assert!(!lock.exists());
        #[allow(clippy::permissions_set_readonly_false)]
        rights.set_readonly(false);
        fs::set_permissions(&file, rights).unwrap();
        assert_eq!(b.bytes(), before);
        git_ok(&b.git, &b.repo(), &["config", "a.b", "c"]);
        assert!(matches!(edit.commit(), Err(SettingsError::Changed)));
        assert!(!lock.exists());
        assert!(b.get("user.name").is_empty());
        b.apply(&keys(PROFILE), &Written::default());
        assert_eq!(b.get("a.b"), ["c"]);
        let gone = b.git.plan_settings(&b.tmp.path().join("no"), &b.scratch, &[], &Written::default(), None);
        assert!(matches!(gone, Err(SettingsError::Gone)));
        assert_eq!(SettingsError::Changed.code(), "configLocked");
        assert_eq!(SettingsError::ReadOnly.code(), "configReadOnly");
    }

    #[cfg(any(windows, target_os = "macos"))]
    #[test]
    fn a_git_folder_that_leads_to_another_computer_is_not_opened() {
        let Some(b) = Bench::new("") else { return };
        let written = b.apply(&keys(PROFILE), &Written::default());
        fs::rename(&b.common, b.repo().join("moved")).unwrap();
        let far = crate::native_path(&crate::testing::far(130, "share/x"));
        #[cfg(windows)]
        {
            let link = std::process::Command::new("cmd").args(["/C", "mklink", "/D"]).arg(&b.common).arg(far).output();
            if !link.unwrap().status.success() {
                return eprintln!("this user may not make symbolic links: nothing is tested");
            }
        }
        #[cfg(unix)]
        std::os::unix::fs::symlink(&far, &b.common).unwrap();
        let started = std::time::Instant::now();
        let refused = [
            b.plan(&keys(PROFILE), &written).unwrap_err(),
            b.git.plan_undo(&b.common, &b.scratch, &written, None).unwrap_err(),
        ];
        assert!(refused.iter().all(|e| matches!(e, SettingsError::Gone)), "{refused:?}");
        assert!(started.elapsed() < Duration::from_secs(5), "{:?}", started.elapsed());
    }

    #[test]
    fn copies_the_end_of_the_app_left_go() {
        let tmp = crate::testing::tempdir();
        for name in ["settings-ab12", "settings-ab12.lock", "other"] {
            fs::write(tmp.path().join(name), "").unwrap();
        }
        fs::create_dir(tmp.path().join("settings-folder")).unwrap();
        sweep_drafts(tmp.path());
        sweep_drafts(&tmp.path().join("no"));
        let mut left: Vec<String> =
            fs::read_dir(tmp.path()).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        left.sort();
        assert_eq!(left, ["other", "settings-folder"]);
    }

    #[cfg(windows)]
    #[test]
    fn a_file_that_is_open_elsewhere_is_waited_for() {
        use std::os::windows::fs::OpenOptionsExt;
        let Some(b) = Bench::new("") else { return };
        let edit = b.plan(&keys(PROFILE), &Written::default()).unwrap();
        // Shared for reading only: nobody may take its place.
        let held = fs::OpenOptions::new().read(true).share_mode(1).open(b.common.join("config")).unwrap();
        let waiting = std::thread::spawn(move || edit.commit());
        std::thread::sleep(Duration::from_millis(120));
        drop(held);
        waiting.join().unwrap().unwrap();
        assert_eq!(b.get("user.email"), ["sam@example.com"]);
    }

    #[test]
    fn changed_parts_are_whole_lines() {
        let of = |a: &str, b: &str| {
            let (old, new) = changed_lines(a.as_bytes(), b.as_bytes());
            (a[old].to_string(), b[new].to_string())
        };
        assert_eq!(of("a\nb = x # c\nd\n", "a\n\tb = y\nd\n"), ("b = x # c\n".into(), "\tb = y\n".into()));
        assert_eq!(of("a\nb = ax\n", "a\nb = bx\n"), ("b = ax\n".into(), "b = bx\n".into()));
        assert_eq!(of("a\nb = x", "a\nb = y\n"), ("b = x".into(), "b = y\n".into()));
        assert_eq!(of("x\n", "x\n"), (String::new(), String::new()));
        assert_eq!(of("", "[u]\n\ta = b\n"), (String::new(), "[u]\n\ta = b\n".into()));
        // Something new in between begins where a line does, whatever the next one begins with.
        assert_eq!(of("[u]\n\tb = 1\n", "[u]\n\tabc = 2\n\tb = 1\n"), (String::new(), "\tabc = 2\n".into()));
        assert_eq!(of("[u]\n\tab = 2\n\tb = 1\n", "[u]\n\tb = 1\n"), ("\tab = 2\n".into(), String::new()));
        assert_eq!(of("[x]\n\ty", "[x]\n\ty\n[u]\n\ta = b\n"), (String::new(), "\n[u]\n\ta = b\n".into()));
    }
}
