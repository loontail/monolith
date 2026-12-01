//! Who last touched each line of a file.
//!
//! Git tells it with `--incremental`: each run of lines as soon as it knows their commit, the
//! newest first, so the last changes of a file with a long history show long before git is done
//! (an 11 000-line file of 500 commits: its first lines after 35 ms, all of them after 440 ms,
//! where `--porcelain` gives them all at once). [`Git::blame_streamed`] tells each part as it comes.
//!
//! `blame.ignoreRevsFile` counts as git does. Git refuses to blame at all when that file is
//! missing, and no command line takes the setting back (the list keeps every value); such a
//! blame, and one whose repository names a list on another computer, runs over a throwaway git
//! folder that has the repository's objects and index and the other settings a blame looks at.

use std::collections::HashMap;
use std::ops::ControlFlow;
use std::path::{Path, PathBuf};

use crate::checkout::Checkout;
use crate::checks::{is_commit_id, plain_path};
use crate::config::Config;
use crate::graph::{MAX_NAME, MAX_SUBJECT, cut};
use crate::identity::ProcessIdentity;
use crate::invocation::Kind;
use crate::run::{Git, GitError, MAX_STDOUT, RunOut, RunSpec};

/// Lines blamed at most; a longer file answers `truncated`.
pub const MAX_LINES: usize = 200_000;

/// The commit of a line git did not tell (only where it stopped before the end).
pub const UNTOLD: u32 = u32::MAX;

/// A commit that a line comes from.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BlameCommit {
    pub id: String,
    pub author: String,
    pub email: String,
    /// Author time, seconds since 1970.
    pub at: i64,
    pub summary: String,
    /// Not a commit: the line is not committed yet.
    pub uncommitted: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Blame {
    pub commits: Vec<BlameCommit>,
    /// The index in `commits` of each line ([`UNTOLD`] where git stopped before telling it).
    pub lines: Vec<u32>,
    /// The file has more than [`MAX_LINES`] lines, or git printed more than is read.
    pub truncated: bool,
}

/// Lines that git gave one commit: `count` lines from `line` (0-based), of `commits[commit]`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct BlameRun {
    pub line: u32,
    pub count: u32,
    pub commit: u32,
}

/// What a blame told since its last part: the commits it found, which follow those of the parts
/// before in its list, and the runs of lines it gave a commit.
#[derive(Clone, Copy, Debug)]
pub struct BlamePart<'a> {
    pub commits: &'a [BlameCommit],
    pub runs: &'a [BlameRun],
}

/// Why there is no blame.
#[derive(Debug, thiserror::Error)]
pub enum BlameError {
    /// Git does not track the file (or not in that commit).
    #[error("the file is not committed")]
    NotTracked,
    #[error(transparent)]
    Git(#[from] GitError),
}

/// Reads `blame --incremental` as it arrives. Each entry is `<commit> <its line> <line> <lines>`,
/// then the commit's facts the first time it comes, then `filename`, which ends it.
#[derive(Default)]
struct Parser {
    partial: Vec<u8>,
    taken: usize,
    blame: Blame,
    known: HashMap<String, u32>,
    /// The entry being read.
    entry: Option<BlameRun>,
    /// The commits whose first entry ended: their facts are all there.
    whole: usize,
    /// The commits a part told already, and the runs since the last part.
    told: usize,
    runs: Vec<BlameRun>,
}

impl Parser {
    fn feed(&mut self, bytes: &[u8]) -> ControlFlow<()> {
        self.taken += bytes.len();
        if self.taken > MAX_STDOUT {
            self.blame.truncated = true;
            return ControlFlow::Break(());
        }
        for piece in bytes.split_inclusive(|b| *b == b'\n') {
            self.partial.extend_from_slice(piece);
            if piece.last() != Some(&b'\n') {
                continue;
            }
            let line = std::mem::take(&mut self.partial);
            self.line(&line[..line.len() - 1])?;
        }
        ControlFlow::Continue(())
    }

    fn line(&mut self, line: &[u8]) -> ControlFlow<()> {
        let text = String::from_utf8_lossy(line);
        let (key, value) = text.split_once(' ').unwrap_or((&text, ""));
        if is_commit_id(key) {
            let mut numbers = value.split(' ').map(|n| n.parse::<u32>().ok());
            self.entry = match (numbers.next(), numbers.next(), numbers.next()) {
                (_, Some(Some(at)), Some(Some(count))) if at > 0 => {
                    if (at - 1) as usize + count as usize > MAX_LINES {
                        self.blame.truncated = true;
                        return ControlFlow::Break(());
                    }
                    Some(BlameRun { line: at - 1, count, commit: self.commit(key) })
                }
                _ => None,
            };
            return ControlFlow::Continue(());
        }
        let Some(entry) = self.entry else { return ControlFlow::Continue(()) };
        if key == "filename" {
            let (from, to) = (entry.line as usize, entry.line as usize + entry.count as usize);
            if self.blame.lines.len() < to {
                self.blame.lines.resize(to, UNTOLD);
            }
            self.blame.lines[from..to].fill(entry.commit);
            self.whole = self.whole.max(entry.commit as usize + 1);
            self.runs.push(entry);
            self.entry = None;
            return ControlFlow::Continue(());
        }
        let Some(commit) = self.blame.commits.get_mut(entry.commit as usize) else {
            return ControlFlow::Continue(());
        };
        match key {
            "author" => commit.author = cut(value, MAX_NAME),
            "author-mail" => {
                commit.email = cut(value.trim_start_matches('<').trim_end_matches('>'), MAX_NAME);
            }
            "author-time" => commit.at = value.trim().parse().unwrap_or(0),
            "summary" => commit.summary = cut(value.trim_end(), MAX_SUBJECT),
            _ => {}
        }
        ControlFlow::Continue(())
    }

    /// The place of a commit in the list, which a new one joins.
    fn commit(&mut self, id: &str) -> u32 {
        if let Some(at) = self.known.get(id) {
            return *at;
        }
        let at = u32::try_from(self.blame.commits.len()).unwrap_or(u32::MAX);
        self.known.insert(id.to_string(), at);
        self.blame.commits.push(BlameCommit {
            id: id.to_string(),
            author: String::new(),
            email: String::new(),
            at: 0,
            summary: String::new(),
            uncommitted: id.bytes().all(|b| b == b'0'),
        });
        at
    }

    /// What was told since the last part, to `on_part`; nothing when no line was.
    fn tell(&mut self, on_part: &mut dyn FnMut(BlamePart<'_>)) {
        if self.runs.is_empty() {
            return;
        }
        let whole = self.whole.min(self.blame.commits.len());
        on_part(BlamePart { commits: &self.blame.commits[self.told.min(whole)..whole], runs: &self.runs });
        self.told = whole;
        self.runs.clear();
    }
}

/// One setting as a config file's lines; `None` for what must not be in one.
fn setting(key: &str, value: Option<&str>) -> Option<String> {
    let (section, name) = key.rsplit_once('.')?;
    let quoted = |text: &str| text.replace('\\', "\\\\").replace('"', "\\\"");
    let header = match section.split_once('.') {
        Some((section, sub)) => format!("[{section} \"{}\"]", quoted(sub)),
        None => format!("[{section}]"),
    };
    Some(match value {
        None => format!("{header}\n\t{name}\n"),
        Some(v) => {
            let v = quoted(v).replace('\n', "\\n").replace('\t', "\\t");
            format!("{header}\n\t{name} = \"{v}\"\n")
        }
    })
}

/// The sections a blame looks at. No other one goes into a file: they may hold secrets
/// (`http.extraHeader`, `url.<address>.insteadOf`).
const SECTIONS: &[&str] = &["attr", "blame", "core", "diff", "extensions", "filter", "i18n", "index", "mailmap"];

/// The settings a blame looks at but the ignored-revisions list, includes resolved, for a git
/// folder of its own.
fn settings_without_list(config: &Config) -> String {
    let mut text = String::new();
    for e in config.entries() {
        let key = e.key.to_ascii_lowercase();
        let looked_at = key.split_once('.').is_some_and(|(section, _)| SECTIONS.contains(&section));
        let left_out = matches!(
            key.as_str(),
            "blame.ignorerevsfile"
                | "core.worktree"
                | "core.bare"
                | "extensions.worktreeconfig"
                | "extensions.refstorage"
        );
        if looked_at
            && !left_out
            && let Some(s) = setting(&e.key, e.value.as_deref())
        {
            text.push_str(&s);
        }
    }
    text.push_str("[core]\n\tbare = false\n");
    text
}

/// A git folder that goes when it is dropped.
struct Throwaway(PathBuf);

impl Drop for Throwaway {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

impl Throwaway {
    fn make(checkout: &Checkout, head: &str) -> Result<Throwaway, GitError> {
        let mut bytes = [0u8; 8];
        getrandom::fill(&mut bytes).map_err(|e| GitError::Invalid(e.to_string()))?;
        let name: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
        let dir = Throwaway(std::env::temp_dir().join(format!("monolith-blame-{name}")));
        let at = |part: &str| dir.0.join(part);
        for sub in ["objects", "refs", "info"] {
            std::fs::create_dir_all(at(sub))?;
        }
        std::fs::write(at("HEAD"), format!("{head}\n"))?;
        std::fs::write(at("config"), settings_without_list(&checkout.config))?;
        std::fs::write(at("none"), "")?;
        for file in ["shallow", "info/attributes", "info/grafts"] {
            let from = checkout.roots.common_dir.join(crate::native_path(file));
            if from.is_file() {
                std::fs::copy(from, dir.0.join(crate::native_path(file)))?;
            }
        }
        Ok(dir)
    }

    fn environment(&self, checkout: &Checkout) -> Vec<(String, String)> {
        let text = |p: &Path| p.display().to_string();
        let roots = &checkout.roots;
        [
            ("GIT_DIR", text(&self.0)),
            ("GIT_WORK_TREE", text(&roots.top_level)),
            ("GIT_INDEX_FILE", text(&roots.git_dir.join("index"))),
            ("GIT_OBJECT_DIRECTORY", text(&roots.common_dir.join("objects"))),
            ("GIT_CONFIG_NOSYSTEM", "1".to_string()),
            ("GIT_CONFIG_GLOBAL", text(&self.0.join("none"))),
        ]
        .map(|(k, v)| (k.to_string(), v))
        .to_vec()
    }
}

/// A list of ignored revisions that cannot be opened, or holds something that is not there.
fn list_is_missing(stderr: &str) -> bool {
    stderr.contains("could not open object name list") || stderr.contains("invalid object name list")
}

impl Git {
    /// The commit of every line of the saved file (or of the file in commit `rev`).
    pub fn blame(&self, checkout: &Checkout, path: &str, rev: Option<&str>) -> Result<Blame, BlameError> {
        self.blame_streamed(checkout, path, rev, &mut |_| {})
    }

    /// [`Git::blame`], each part told to `on_part` as git tells it. A blame that git refuses (one
    /// that starts again over a folder of its own) has told nothing: git refuses before its first line.
    pub fn blame_streamed(
        &self,
        checkout: &Checkout,
        path: &str,
        rev: Option<&str>,
        on_part: &mut dyn FnMut(BlamePart<'_>),
    ) -> Result<Blame, BlameError> {
        if !plain_path(path) || rev.is_some_and(|r| !is_commit_id(r)) {
            return Err(GitError::Invalid("not a file of the repository".into()).into());
        }
        let home = self.home();
        if !checkout.config.names_far_file("blame.ignorerevsfile", &checkout.roots.top_level, home.as_deref()) {
            let (out, blame) = self.blame_as(checkout, path, rev, &ProcessIdentity::none(), on_part)?;
            if out.stopped || out.success() {
                return Ok(blame);
            }
            if !list_is_missing(&out.stderr) {
                return Err(self.refused(checkout, path, rev, &out));
            }
        }
        // Where the blame starts; of the saved file that is the commit below it.
        let head = match rev {
            Some(rev) => rev.to_string(),
            None => match self.run(&checkout.roots.top_level, &["rev-parse", "HEAD"], Kind::Read)? {
                out if out.success() => out.text(),
                _ => return Err(BlameError::NotTracked),
            },
        };
        let dir = Throwaway::make(checkout, &head)?;
        let identity = ProcessIdentity { env: dir.environment(checkout), ..ProcessIdentity::none() };
        let (out, blame) = self.blame_as(checkout, path, rev, &identity, on_part)?;
        if out.stopped || out.success() { Ok(blame) } else { Err(self.refused(checkout, path, rev, &out)) }
    }

    fn refused(&self, checkout: &Checkout, path: &str, rev: Option<&str>, out: &RunOut) -> BlameError {
        let says = |p: &str| out.stderr.contains(p);
        // Git says "no such path" also where a partial clone has the name but not the content.
        let named = || {
            let name = format!("{}:{path}", rev.unwrap_or("HEAD"));
            let args = ["rev-parse", "--verify", "--quiet", "--end-of-options", &name];
            self.run(&checkout.roots.top_level, &args, Kind::Read).is_ok_and(|o| o.success())
        };
        let absent = says("no such path") || says("no such ref: HEAD") || says("bad revision 'HEAD'");
        if checkout.config.has_promisor() && (says("Cannot read blob") || absent && named()) {
            return BlameError::Git(GitError::Failed {
                command: "blame".into(),
                code: "128".into(),
                stderr: format!("missing blob: {path}"),
            });
        }
        if absent { BlameError::NotTracked } else { BlameError::Git(out.failure()) }
    }

    fn blame_as(
        &self,
        checkout: &Checkout,
        path: &str,
        rev: Option<&str>,
        identity: &ProcessIdentity,
        on_part: &mut dyn FnMut(BlamePart<'_>),
    ) -> Result<(RunOut, Blame), GitError> {
        let mut args = vec!["blame", "--incremental", "--no-textconv"];
        args.extend(rev);
        args.extend(["--", path]);
        let invocation = self.invocation(&checkout.roots.top_level, &args, Kind::Read, identity);
        let spec = RunSpec::new(invocation, Kind::Read).long();
        let mut parser = Parser::default();
        let out = self.stream(spec, &mut |bytes| {
            let flow = parser.feed(bytes);
            parser.tell(on_part);
            flow
        })?;
        Ok((out, parser.blame))
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::panic)]

    use super::*;
    use crate::testing::{commit_all, git, git_ok, head, init_repo, snapshot, with_env};

    fn by_line(b: &Blame) -> Vec<&str> {
        b.lines.iter().map(|at| b.commits[*at as usize].summary.as_str()).collect()
    }

    #[test]
    fn every_line_has_its_commit_also_through_a_rename_and_before_a_commit() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        std::fs::write(repo.join("one.txt"), "a\nb\nc\n").unwrap();
        commit_all(&git, &repo, "first lines");
        git_ok(&git, &repo, &["mv", "one.txt", "two file.txt"]);
        std::fs::write(repo.join("two file.txt"), "a\nB\nc\n").unwrap();
        commit_all(&git, &repo, "second\n\nbody");
        let second = head(&git, &repo);
        std::fs::write(repo.join("two file.txt"), "a\nB\nc\nnew").unwrap();
        let c = git.checkout(&repo).unwrap();
        let before = snapshot(&repo.join(".git"));
        let b = git.blame(&c, "two file.txt", None).unwrap();
        assert_eq!(b.lines.len(), 4);
        assert_eq!(&by_line(&b)[..3], ["first lines", "second", "first lines"]);
        let last = &b.commits[b.lines[3] as usize];
        assert!(last.uncommitted && !b.commits[b.lines[1] as usize].uncommitted);
        let first = &b.commits[b.lines[0] as usize];
        assert_eq!((first.author.as_str(), first.email.as_str()), ("Test", "test@example.invalid"));
        assert!(first.at > 0 && !b.truncated);
        // As it streams: the parts are the blame, line for line.
        let (mut commits, mut lines) = (Vec::new(), vec![UNTOLD; 4]);
        let streamed = git
            .blame_streamed(&c, "two file.txt", None, &mut |part| {
                commits.extend(part.commits.iter().cloned());
                for run in part.runs {
                    lines[run.line as usize..(run.line + run.count) as usize].fill(run.commit);
                }
            })
            .unwrap();
        assert_eq!((commits, lines), (streamed.commits.clone(), streamed.lines.clone()));
        // The same as the blame before, but for the time of the lines not committed: git's "now",
        // which is another second when the two reads straddle one.
        let timeless = |b: &Blame| {
            let mut b = b.clone();
            b.commits.iter_mut().filter(|c| c.uncommitted).for_each(|c| c.at = 0);
            b
        };
        assert_eq!(timeless(&streamed), timeless(&b));
        // Of a commit: without the work tree's line.
        assert_eq!(git.blame(&c, "two file.txt", Some(&second)).unwrap().lines.len(), 3);
        // Untracked, not in that commit, refused names.
        std::fs::write(repo.join("untracked.txt"), "x\n").unwrap();
        for (path, rev) in [("untracked.txt", None), ("one.txt", Some(second.as_str()))] {
            assert!(matches!(git.blame(&c, path, rev), Err(BlameError::NotTracked)), "{path}");
        }
        assert!(matches!(git.blame(&c, "../x", None), Err(BlameError::Git(GitError::Invalid(_)))));
        assert!(matches!(git.blame(&c, "two file.txt", Some("HEAD")), Err(BlameError::Git(_))));
        assert_eq!(snapshot(&repo.join(".git")), before);
    }

    #[test]
    fn a_list_of_ignored_revisions_counts_and_a_missing_one_is_ignored() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        std::fs::write(repo.join("f.txt"), "a\nb\n").unwrap();
        commit_all(&git, &repo, "written");
        std::fs::write(repo.join("f.txt"), "  a\n  b\n").unwrap();
        commit_all(&git, &repo, "indented");
        let indented = head(&git, &repo);
        let lines = |git: &Git| {
            let c = git.checkout(&repo).unwrap();
            let b = git.blame(&c, "f.txt", None).unwrap();
            by_line(&b).into_iter().map(str::to_string).collect::<Vec<_>>()
        };
        assert_eq!(lines(&git), ["indented", "indented"]);
        git_ok(&git, &repo, &["config", "blame.ignoreRevsFile", ".git-blame-ignore-revs"]);
        // The file is not there: git itself refuses, the blame does not.
        assert!(git.read(&repo, &["blame", "--porcelain", "--", "f.txt"]).is_err());
        git_ok(&git, &repo, &["config", "filter.we\"ird\\name.description", "two\nlines \"quoted\""]);
        git_ok(&git, &repo, &["config", "http.extraHeader", "Authorization: s3cret"]);
        git_ok(&git, &repo, &["config", "url.https://me:s3cret@h.insteadOf", "x:"]);
        assert_eq!(lines(&git), ["indented", "indented"]);
        let kept = settings_without_list(&git.checkout(&repo).unwrap().config);
        assert!(kept.contains("[filter \"we") && kept.contains("repositoryformatversion"), "{kept}");
        assert!(!kept.contains("s3cret") && !kept.contains("ignore-revs"), "a secret goes into no file: {kept}");
        // The work tree still counts in the second way.
        std::fs::write(repo.join("f.txt"), "  a\n  b\nnew\n").unwrap();
        let c = git.checkout(&repo).unwrap();
        let b = git.blame(&c, "f.txt", None).unwrap();
        assert!(b.commits[b.lines[2] as usize].uncommitted);
        // Of a commit, also where HEAD names none.
        git_ok(&git, &repo, &["symbolic-ref", "HEAD", "refs/heads/none"]);
        let c = git.checkout(&repo).unwrap();
        let b = git.blame(&c, "f.txt", Some(&indented)).unwrap();
        assert_eq!(by_line(&b), ["indented", "indented"]);
        assert!(matches!(git.blame(&c, "f.txt", None), Err(BlameError::NotTracked)));
        git_ok(&git, &repo, &["symbolic-ref", "HEAD", "refs/heads/main"]);
        let left = std::fs::read_dir(std::env::temp_dir())
            .unwrap()
            .filter_map(Result::ok)
            .filter(|e| e.file_name().to_string_lossy().starts_with("monolith-blame-"))
            .filter(|e| std::fs::read_to_string(e.path().join("HEAD")).is_ok_and(|h| h.trim() == indented))
            .count();
        assert_eq!(left, 0, "the throwaway folder goes");
        std::fs::write(repo.join(".git-blame-ignore-revs"), format!("{indented}\n")).unwrap();
        assert_eq!(lines(&git)[..2], ["written", "written"]);
    }

    #[test]
    fn a_partial_clone_says_that_the_content_is_not_there() {
        let Some(git) = with_env(&[]) else { return };
        let tmp = tempfile::tempdir().unwrap();
        let src = init_repo(&git, &tmp.path().join("src"));
        git_ok(&git, &src, &["config", "uploadpack.allowFilter", "true"]);
        std::fs::write(src.join("README.md"), "# two\n").unwrap();
        commit_all(&git, &src, "two");
        let url = format!("file://{}", src.display().to_string().replace('\\', "/"));
        git_ok(&git, tmp.path(), &["clone", "-q", "--filter=blob:none", &url, "part"]);
        let part = tmp.path().join("part");
        let c = git.checkout(&part).unwrap();
        let first = git_ok(&git, &part, &["rev-parse", "HEAD~1"]);
        match git.blame(&c, "README.md", Some(&first)) {
            Err(BlameError::Git(e)) => assert_eq!(e.code(), "notDownloaded", "{e}"),
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn parts_tell_runs_as_they_end_and_commits_once_their_facts_are_there() {
        let (a, b) = ("a".repeat(40), "b".repeat(40));
        let raw = format!(
            "{b} 3 3 2\nauthor Lee Park\nauthor-mail <lee@example.invalid>\nauthor-time 20\nsummary Newer\n\
             filename f\n{a} 1 1 2\nauthor Sam\nauthor-mail <sam@example.invalid>\nauthor-time 10\n\
             summary Older\nprevious {b} f\nfilename f\n{b} 6 5 1\nfilename f\n"
        );
        let mut p = Parser::default();
        let mut parts: Vec<(Vec<String>, Vec<BlameRun>)> = Vec::new();
        // In pieces that end anywhere: in the middle of an entry, of a line.
        for piece in raw.as_bytes().chunks(23) {
            assert!(p.feed(piece).is_continue());
            p.tell(&mut |part| {
                let ids = part.commits.iter().map(|c| format!("{} {}", c.author, c.summary)).collect();
                parts.push((ids, part.runs.to_vec()));
            });
        }
        let ids: Vec<String> = parts.iter().flat_map(|(ids, _)| ids.clone()).collect();
        assert_eq!(ids, ["Lee Park Newer", "Sam Older"], "each commit once, whole");
        let runs: Vec<BlameRun> = parts.iter().flat_map(|(_, runs)| runs.clone()).collect();
        assert_eq!(
            runs,
            [
                BlameRun { line: 2, count: 2, commit: 0 },
                BlameRun { line: 0, count: 2, commit: 1 },
                BlameRun { line: 4, count: 1, commit: 0 },
            ]
        );
        assert!(parts.iter().all(|(_, runs)| !runs.is_empty()), "a part tells lines");
        assert_eq!(p.blame.lines, [1, 1, 0, 0, 0]);
        assert_eq!(p.blame.commits[0].email, "lee@example.invalid");
        assert_eq!(p.blame.commits[1].at, 10);
    }

    #[test]
    fn a_very_long_file_is_cut() {
        let mut p = Parser::default();
        let id = "a".repeat(40);
        // The last line it takes, then one more.
        assert!(p.feed(format!("{id} 1 {MAX_LINES} 1\nfilename f\n").as_bytes()).is_continue());
        assert!(!p.blame.truncated && p.blame.lines.len() == MAX_LINES);
        assert!(p.feed(format!("{id} 2 {} 1\nfilename f\n", MAX_LINES + 1).as_bytes()).is_break());
        assert!(p.blame.truncated && p.blame.lines.len() == MAX_LINES);
        // The lines before it were not told: they say so.
        assert_eq!(p.blame.lines[0], UNTOLD);
        // A line without an end.
        let mut p = Parser::default();
        let chunk = vec![b'x'; 1 << 20];
        assert!((0..MAX_STDOUT >> 20).all(|_| p.feed(&chunk).is_continue()));
        assert!(p.feed(b"x").is_break() && p.blame.truncated);
    }

    #[test]
    fn settings_survive_being_written_again() {
        assert_eq!(setting("user.name", Some("A \"b\" \\ c")).unwrap(), "[user]\n\tname = \"A \\\"b\\\" \\\\ c\"\n");
        assert_eq!(setting("x.y.z.flag", None).unwrap(), "[x \"y.z\"]\n\tflag\n");
        assert_eq!(setting("nosection", Some("x")), None);
    }
}
