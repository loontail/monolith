//! Making, copying and removing skills from Settings, Tools (docs/design/redesign/context-tools.md
//! 2.8, 6.10), in the account's settings folder or a project's `.claude`:
//!
//! - **Create** writes `skills\<name>\SKILL.md`: a frontmatter with the name and the description, and
//!   one heading. Nothing that is there is replaced.
//! - **From a folder** copies a folder the user picked that holds a `SKILL.md`: at most
//!   [`MAX_IMPORT_FILES`] files and [`MAX_IMPORT_BYTES`] in all, no link anywhere in it, and never a
//!   credential file (those are not read).
//! - **Remove** moves the skill's folder (a command's file) to the Recycle Bin.
//!
//! Every file is written through [`monolith_workspace::held`]: the folders are held without
//! following a link, and a file is only ever made, never replaced. A project's skills are held from
//! the project's folder ([`SkillPlace`]), so a `.claude` that is not there yet is made and one that is
//! a link is refused. Nothing here logs a name, a path or a text.

use std::path::{Path, PathBuf};

use monolith_core::tools::is_skill_name;
use monolith_core::workspace::FsErrorCode;
use monolith_workspace::held::{self, HeldError};

/// A skill's description at most (characters).
pub const MAX_DESCRIPTION: usize = 1_024;
/// The files of a skill copied from a folder at most.
pub const MAX_IMPORT_FILES: usize = 200;
/// Their size together at most.
pub const MAX_IMPORT_BYTES: u64 = 10 << 20;
/// How deep a copied skill's folders go at most.
const MAX_IMPORT_DEPTH: usize = 8;

/// Why a skill was not made, copied or removed.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SkillError {
    /// Not a name the CLI takes (`skillName`).
    Name,
    /// A skill of that name is there (`skillExists`).
    Exists,
    /// The folder holds no `SKILL.md` (`noSkill`).
    NoSkill,
    /// More than [`MAX_IMPORT_FILES`] files (`skillTooMany`).
    TooMany,
    /// More than [`MAX_IMPORT_BYTES`] (`skillTooLarge`).
    TooLarge,
    /// A link in it or on the way (`skillLink`).
    Link,
    Fs(FsErrorCode),
}

impl SkillError {
    pub fn code(self) -> &'static str {
        match self {
            SkillError::Name => "skillName",
            SkillError::Exists => "skillExists",
            SkillError::NoSkill => "noSkill",
            SkillError::TooMany => "skillTooMany",
            SkillError::TooLarge => "skillTooLarge",
            SkillError::Link => "skillLink",
            SkillError::Fs(FsErrorCode::InUse) => "inUse",
            SkillError::Fs(FsErrorCode::NotFound) => "notFound",
            SkillError::Fs(FsErrorCode::Unavailable) => "noRecycleBin",
            SkillError::Fs(FsErrorCode::ReadOnly) => "readOnly",
            SkillError::Fs(_) => "denied",
        }
    }
}

impl std::fmt::Display for SkillError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            SkillError::Name => "a skill's name is lowercase letters, digits and hyphens",
            SkillError::Exists => "a skill of that name is there",
            SkillError::NoSkill => "the folder holds no SKILL.md",
            SkillError::TooMany => "the folder holds more than 200 files",
            SkillError::TooLarge => "the folder holds more than 10 MB",
            SkillError::Link => "the folder holds a link",
            SkillError::Fs(FsErrorCode::InUse) => "another program holds it",
            SkillError::Fs(FsErrorCode::NotFound) => "it is not there any more",
            SkillError::Fs(FsErrorCode::Unavailable) => "this drive has no Recycle Bin",
            SkillError::Fs(_) => "it cannot be changed here",
        })
    }
}

impl From<HeldError> for SkillError {
    fn from(e: HeldError) -> SkillError {
        match e {
            HeldError::Link => SkillError::Link,
            HeldError::Code(code) => SkillError::Fs(code),
        }
    }
}

/// Where skills and commands are: the account's settings folder, or a project's `.claude` held from
/// the project's folder.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SkillPlace {
    /// The folder that is held: links below it are refused.
    pub root: PathBuf,
    /// From `root` to the folder that holds `skills` and `commands`.
    pub base: Vec<String>,
}

impl SkillPlace {
    pub fn account(config_dir: PathBuf) -> SkillPlace {
        SkillPlace { root: config_dir, base: Vec::new() }
    }

    pub fn project(folder: PathBuf) -> SkillPlace {
        SkillPlace { root: folder, base: vec![".claude".into()] }
    }

    /// The folder that holds `skills` and `commands`.
    pub fn path(&self) -> PathBuf {
        let mut path = self.root.clone();
        path.extend(&self.base);
        path
    }

    /// `rel` below [`SkillPlace::path`], from `root`.
    fn held<'a>(&'a self, rel: &[&'a str]) -> Vec<&'a str> {
        self.base.iter().map(String::as_str).chain(rel.iter().copied()).collect()
    }

    /// A link on the way from `root` to the skills' folder.
    fn linked(&self) -> bool {
        let mut path = self.root.clone();
        self.base.iter().any(|part| {
            path.push(part);
            std::fs::symlink_metadata(&path).is_ok_and(|m| m.file_type().is_symlink())
        })
    }
}

/// A description on one line, without hidden characters.
fn one_line(text: &str) -> String {
    let words: Vec<&str> = text.split_whitespace().collect();
    let line: String = words.join(" ").chars().filter(|c| !c.is_control()).take(MAX_DESCRIPTION).collect();
    line
}

/// A YAML string in double quotes.
fn quoted(text: &str) -> String {
    format!("\"{}\"", text.replace('\\', "\\\\").replace('"', "\\\""))
}

/// A new skill's `SKILL.md`.
pub fn skill_text(name: &str, description: &str) -> String {
    let description = one_line(description);
    let mut text = format!("---\nname: {name}\n");
    if !description.is_empty() {
        text.push_str(&format!("description: {}\n", quoted(&description)));
    }
    text.push_str(&format!("---\n\n# {name}\n"));
    text
}

/// Nothing of that name is there, link or not, and nothing on the way is a link.
fn free(place: &SkillPlace, name: &str) -> Result<(), SkillError> {
    if place.linked() {
        return Err(SkillError::Link);
    }
    match std::fs::symlink_metadata(place.path().join("skills").join(name)) {
        Ok(_) => Err(SkillError::Exists),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(_) => Err(SkillError::Fs(FsErrorCode::Denied)),
    }
}

/// Makes one file that is not there (`rel` below the skills' folder).
fn make(place: &SkillPlace, rel: &[&str], bytes: &[u8]) -> Result<(), SkillError> {
    let file = held::open(&place.root, &place.held(rel), MAX_IMPORT_BYTES)?;
    if file.bytes().is_some() {
        return Err(SkillError::Exists);
    }
    file.replace(bytes)?;
    Ok(())
}

/// Writes `skills\<name>\SKILL.md` in `place` (blocking); where it is, below the skills' folder.
pub fn create(place: &SkillPlace, name: &str, description: &str) -> Result<Vec<String>, SkillError> {
    if !is_skill_name(name) {
        return Err(SkillError::Name);
    }
    free(place, name)?;
    make(place, &["skills", name, "SKILL.md"], skill_text(name, description).as_bytes())?;
    Ok(vec!["skills".into(), name.into(), "SKILL.md".into()])
}

/// The files of a folder that is copied, relative to it, with their bytes.
type Files = Vec<(Vec<String>, Vec<u8>)>;

/// Reads a picked skill folder whole before anything is written.
fn read_folder(from: &Path) -> Result<Files, SkillError> {
    let mut out = Vec::new();
    let mut total = 0u64;
    let mut queue = vec![(from.to_path_buf(), Vec::<String>::new())];
    while let Some((dir, rel)) = queue.pop() {
        if rel.len() > MAX_IMPORT_DEPTH {
            return Err(SkillError::TooMany);
        }
        let list = std::fs::read_dir(&dir).map_err(|_| SkillError::Fs(FsErrorCode::Denied))?;
        for entry in list {
            let entry = entry.map_err(|_| SkillError::Fs(FsErrorCode::Denied))?;
            let name = entry.file_name().to_string_lossy().into_owned();
            let path = entry.path();
            let meta = std::fs::symlink_metadata(&path).map_err(|_| SkillError::Fs(FsErrorCode::Denied))?;
            if meta.file_type().is_symlink() {
                return Err(SkillError::Link);
            }
            // A credential file is not read, so it is not copied either.
            if crate::trust::is_protected_name(&name) {
                continue;
            }
            let mut inner = rel.clone();
            inner.push(name);
            if meta.is_dir() {
                queue.push((path, inner));
                continue;
            }
            if out.len() >= MAX_IMPORT_FILES {
                return Err(SkillError::TooMany);
            }
            total += meta.len();
            if total > MAX_IMPORT_BYTES {
                return Err(SkillError::TooLarge);
            }
            let bytes = std::fs::read(&path).map_err(|_| SkillError::Fs(FsErrorCode::Denied))?;
            out.push((inner, bytes));
        }
    }
    Ok(out)
}

/// Copies a picked folder that holds a `SKILL.md` to `skills\<its name>` in `place` (blocking): its
/// name and where its `SKILL.md` is now, below the skills' folder.
pub fn import(place: &SkillPlace, from: &Path) -> Result<(String, Vec<String>), SkillError> {
    let name = from.file_name().map(|n| n.to_string_lossy().to_lowercase()).ok_or(SkillError::Name)?;
    if !is_skill_name(&name) {
        return Err(SkillError::Name);
    }
    let meta = std::fs::symlink_metadata(from).map_err(|_| SkillError::Fs(FsErrorCode::NotFound))?;
    if meta.file_type().is_symlink() {
        return Err(SkillError::Link);
    }
    if !meta.is_dir() {
        return Err(SkillError::NoSkill);
    }
    match std::fs::symlink_metadata(from.join("SKILL.md")) {
        Ok(m) if m.is_file() && !m.file_type().is_symlink() => {}
        Ok(m) if m.file_type().is_symlink() => return Err(SkillError::Link),
        _ => return Err(SkillError::NoSkill),
    }
    free(place, &name)?;
    let files = read_folder(from)?;
    for (rel, bytes) in &files {
        let mut parts = vec!["skills", name.as_str()];
        parts.extend(rel.iter().map(String::as_str));
        make(place, &parts, bytes)?;
    }
    Ok((name.clone(), vec!["skills".into(), name, "SKILL.md".into()]))
}

/// What moves an entry to the Recycle Bin ([`held::recycle`]; tests pass their own).
pub type Bin<'a> = &'a (dyn Fn(&Path, &[&str]) -> Result<(), HeldError> + Sync);

/// Moves a skill's folder or a command's file of `place` to the Recycle Bin (blocking; `rel` below
/// the skills' folder).
pub fn remove(place: &SkillPlace, rel: &[String], bin: Bin<'_>) -> Result<(), SkillError> {
    let parts: Vec<&str> = rel.iter().map(String::as_str).collect();
    let skill = matches!(parts.as_slice(), ["skills", name] if !name.is_empty());
    let command = parts.first() == Some(&"commands") && parts.last().is_some_and(|f| f.to_lowercase().ends_with(".md"));
    if !skill && !command {
        return Err(SkillError::Fs(FsErrorCode::Denied));
    }
    if place.linked() {
        return Err(SkillError::Link);
    }
    bin(&place.root, &place.held(&parts))?;
    Ok(())
}

/// Where a skill's file opens: its folder (an account's own text is a root of its own) and the file
/// in it (`file` below the skills' folder).
pub fn file_root(place: &SkillPlace, file: &[String]) -> Option<(PathBuf, String)> {
    let (name, dirs) = file.split_last()?;
    let mut folder = place.path();
    folder.extend(dirs);
    Some((folder, name.clone()))
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use std::sync::Mutex;

    use super::*;

    #[test]
    fn a_new_skill_has_its_frontmatter_and_one_heading() {
        assert_eq!(
            skill_text("release-notes", "Write the \"notes\"\nfor a release\\ "),
            "---\nname: release-notes\ndescription: \"Write the \\\"notes\\\" for a release\\\\\"\n---\n\n# release-notes\n"
        );
        assert_eq!(skill_text("pdf", "  "), "---\nname: pdf\n---\n\n# pdf\n");
        let long = skill_text("x", &"d".repeat(2_000));
        assert!(long.contains(&"d".repeat(MAX_DESCRIPTION)) && !long.contains(&"d".repeat(MAX_DESCRIPTION + 1)));
    }

    #[cfg(windows)]
    fn junction(link: &Path, to: &Path) {
        let made = std::process::Command::new("cmd").args(["/C", "mklink", "/J"]).arg(link).arg(to).output().unwrap();
        assert!(made.status.success(), "{made:?}");
    }

    #[cfg(windows)]
    #[test]
    fn create_makes_the_file_and_replaces_nothing() {
        let tmp = tempfile::tempdir().unwrap();
        let place = SkillPlace::account(tmp.path().to_path_buf());
        let rel = create(&place, "release-notes", "Notes").unwrap();
        assert_eq!(rel, ["skills", "release-notes", "SKILL.md"]);
        let text = std::fs::read_to_string(tmp.path().join("skills").join("release-notes").join("SKILL.md")).unwrap();
        assert!(text.starts_with("---\nname: release-notes\n"));
        assert_eq!(create(&place, "release-notes", "Again"), Err(SkillError::Exists));
        assert_eq!(create(&place, "Release Notes", ""), Err(SkillError::Name));
        std::fs::create_dir_all(tmp.path().join("skills").join("empty")).unwrap();
        assert_eq!(create(&place, "empty", ""), Err(SkillError::Exists), "an existing folder is not filled");
    }

    /// A project without `.claude` gets one; a `.claude` that is a link is refused, and nothing is
    /// made or taken where it points.
    #[cfg(windows)]
    #[test]
    fn a_projects_claude_folder_is_made_and_never_followed() {
        let tmp = tempfile::tempdir().unwrap();
        let fresh = tmp.path().join("fresh");
        std::fs::create_dir_all(&fresh).unwrap();
        let rel = create(&SkillPlace::project(fresh.clone()), "release-notes", "").unwrap();
        assert_eq!(rel, ["skills", "release-notes", "SKILL.md"]);
        assert!(fresh.join(".claude").join("skills").join("release-notes").join("SKILL.md").is_file());

        let hostile = tmp.path().join("hostile");
        let elsewhere = tmp.path().join("elsewhere");
        std::fs::create_dir_all(&hostile).unwrap();
        std::fs::create_dir_all(elsewhere.join("skills").join("kept")).unwrap();
        junction(&hostile.join(".claude"), &elsewhere);
        let place = SkillPlace::project(hostile);
        assert_eq!(create(&place, "planted", ""), Err(SkillError::Link));
        let pick = tmp.path().join("pick").join("triage");
        std::fs::create_dir_all(&pick).unwrap();
        std::fs::write(pick.join("SKILL.md"), "x").unwrap();
        assert_eq!(import(&place, &pick), Err(SkillError::Link));
        let bin = |_: &Path, _: &[&str]| -> Result<(), HeldError> { panic!("nothing is taken through a link") };
        assert_eq!(remove(&place, &["skills".into(), "kept".into()], &bin), Err(SkillError::Link));
        let names: Vec<_> =
            std::fs::read_dir(elsewhere.join("skills")).unwrap().map(|e| e.unwrap().file_name()).collect();
        assert_eq!(names, ["kept"]);
    }

    #[cfg(windows)]
    #[test]
    fn a_folder_is_copied_whole_or_not_at_all() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("account");
        std::fs::create_dir_all(&root).unwrap();
        let from = tmp.path().join("pick").join("triage");
        std::fs::create_dir_all(from.join("scripts")).unwrap();
        std::fs::write(from.join("SKILL.md"), "---\nname: triage\n---\n").unwrap();
        std::fs::write(from.join("scripts").join("run.ps1"), "Write-Output 1").unwrap();
        std::fs::write(from.join(".credentials.json"), "{\"secret\":1}").unwrap();
        let place = SkillPlace::account(root.clone());
        let (name, rel) = import(&place, &from).unwrap();
        assert_eq!(
            (name.as_str(), rel.as_slice()),
            ("triage", ["skills", "triage", "SKILL.md"].map(String::from).as_slice())
        );
        let copied = root.join("skills").join("triage");
        assert_eq!(std::fs::read_to_string(copied.join("scripts").join("run.ps1")).unwrap(), "Write-Output 1");
        assert!(!copied.join(".credentials.json").exists(), "a credential file is never read");
        assert_eq!(import(&place, &from), Err(SkillError::Exists));
        // Without a SKILL.md, with too many files, or with a link: nothing is written.
        let bare = tmp.path().join("pick").join("bare");
        std::fs::create_dir_all(&bare).unwrap();
        assert_eq!(import(&place, &bare), Err(SkillError::NoSkill));
        let many = tmp.path().join("pick").join("many");
        std::fs::create_dir_all(&many).unwrap();
        std::fs::write(many.join("SKILL.md"), "x").unwrap();
        for i in 0..MAX_IMPORT_FILES {
            std::fs::write(many.join(format!("f{i}.txt")), "x").unwrap();
        }
        assert_eq!(import(&place, &many), Err(SkillError::TooMany));
        assert!(!root.join("skills").join("many").exists());
        let linked = tmp.path().join("pick").join("linked");
        std::fs::create_dir_all(&linked).unwrap();
        std::fs::write(linked.join("SKILL.md"), "x").unwrap();
        junction(&linked.join("out"), tmp.path());
        assert_eq!(import(&place, &linked), Err(SkillError::Link));
        assert!(!root.join("skills").join("linked").exists());
    }

    #[test]
    fn remove_takes_a_skills_folder_or_a_commands_file_only() {
        let seen = Mutex::new(Vec::new());
        let bin = |_: &Path, rel: &[&str]| {
            seen.lock().unwrap().push(rel.join("/"));
            Ok(())
        };
        let account = SkillPlace::account(PathBuf::from(r"D:\monolith-test\account"));
        let project = SkillPlace::project(PathBuf::from(r"D:\monolith-test\atlas"));
        let rel = |parts: &[&str]| parts.iter().map(|p| (*p).to_string()).collect::<Vec<_>>();
        remove(&account, &rel(&["skills", "pdf"]), &bin).unwrap();
        remove(&account, &rel(&["commands", "git", "ship.md"]), &bin).unwrap();
        remove(&project, &rel(&["skills", "deploy"]), &bin).unwrap();
        for bad in [&["skills"][..], &["skills", "pdf", "SKILL.md"], &["settings.json"], &["commands", "x.txt"], &[]] {
            assert_eq!(remove(&account, &rel(bad), &bin), Err(SkillError::Fs(FsErrorCode::Denied)), "{bad:?}");
        }
        assert_eq!(*seen.lock().unwrap(), ["skills/pdf", "commands/git/ship.md", ".claude/skills/deploy"]);
        let gone = |_: &Path, _: &[&str]| Err(HeldError::Code(FsErrorCode::Unavailable));
        assert_eq!(remove(&account, &rel(&["skills", "pdf"]), &gone).unwrap_err().code(), "noRecycleBin");
    }
}
