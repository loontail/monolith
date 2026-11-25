//! The keys a profile can sign its commits with, and a proof that one works
//! (docs/design/redesign/git-profiles.md 6.13): SSH keys, the GPG keys with a secret half, and
//! the key the user's own settings name. Choosing a key signs a throwaway text once, so that a
//! wrong or locked key is found before the first commit. A passphrase is asked by the agents
//! (gpg-agent's window, `SSH_ASKPASS`), never here.

use std::path::Path;
use std::time::Duration;

use monolith_core::{SigningFormat, SigningKey};

use crate::config::Config;
use crate::credential::message;
use crate::invocation::Kind;
use crate::run::{Git, RunSpec};
use crate::ssh::SshKey;
use crate::text;
use crate::tools::{Tools, slashed};

/// How long a look at the GPG keys may take.
const LOOK_LIMIT: Duration = Duration::from_secs(20);
/// How long a proof may take: a passphrase may be asked meanwhile.
const PROBE_LIMIT: Duration = Duration::from_secs(3 * 60);
/// GPG keys looked at.
const MAX_GPG: usize = 64;

/// A GPG key that can sign.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GpgKey {
    /// Its fingerprint (40 or 64 hex digits).
    pub fingerprint: String,
    /// The first user id's name and e-mail.
    pub name: String,
    pub emails: Vec<String>,
    /// `2027-03-01`, when it expires.
    pub expires: Option<String>,
}

/// A key a profile can sign with.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Candidate {
    /// What names it: the SSH key's fingerprint, the GPG key's fingerprint, or `settings`.
    pub id: String,
    pub key: SigningKey,
    /// "Ed25519, SHA256:abc…", or "name, expires 2027-03-01".
    pub detail: String,
    /// The e-mail addresses it says it is of (a GPG key's ids, an SSH key's comment).
    pub emails: Vec<String>,
    /// The key the user's own settings name.
    pub settings: bool,
}

/// The id of the key the user's own settings name.
pub const SETTINGS: &str = "settings";

/// A date of the colon format (seconds since 1970) as `2027-03-01`.
fn date(seconds: &str) -> Option<String> {
    let secs: i64 = seconds.parse().ok()?;
    let days = secs.div_euclid(86_400);
    // Howard Hinnant's days-to-civil.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    Some(format!("{y:04}-{m:02}-{d:02}"))
}

/// The address in `Name <address>`.
fn email_of(uid: &str) -> Option<String> {
    let start = uid.rfind('<')?;
    let end = uid[start..].find('>')? + start;
    Some(uid[start + 1..end].to_ascii_lowercase()).filter(|e| e.contains('@'))
}

/// The keys of `gpg --list-secret-keys --with-colons` that can sign and are neither expired nor
/// revoked.
pub fn read_gpg(listed: &str) -> Vec<GpgKey> {
    let mut out: Vec<GpgKey> = Vec::new();
    let mut usable = false;
    let mut want_fpr = false;
    for line in listed.lines() {
        let f: Vec<&str> = line.split(':').collect();
        match f.first().copied() {
            Some("sec") => {
                let validity = f.get(1).copied().unwrap_or_default();
                let caps = f.get(11).copied().unwrap_or_default();
                usable = !matches!(validity, "e" | "r" | "i" | "d" | "n") && caps.contains(['s', 'S']);
                want_fpr = usable;
                if usable {
                    out.push(GpgKey {
                        fingerprint: String::new(),
                        name: String::new(),
                        emails: Vec::new(),
                        expires: f.get(6).filter(|v| !v.is_empty()).and_then(|v| date(v)),
                    });
                }
            }
            Some("fpr") if want_fpr => {
                if let Some(key) = out.last_mut() {
                    key.fingerprint = f.get(9).copied().unwrap_or_default().to_string();
                }
                want_fpr = false;
            }
            Some("uid") if usable => {
                let validity = f.get(1).copied().unwrap_or_default();
                let uid = f.get(9).copied().unwrap_or_default();
                if let Some(key) = out.last_mut().filter(|_| !matches!(validity, "r" | "e")) {
                    if key.name.is_empty() {
                        key.name = uid.split(" <").next().unwrap_or(uid).trim().chars().take(100).collect();
                    }
                    key.emails.extend(email_of(uid));
                }
            }
            Some("ssb" | "pub" | "sub") => want_fpr = false,
            _ => {}
        }
    }
    out.retain(|k| (40..=64).contains(&k.fingerprint.len()) && k.fingerprint.chars().all(|c| c.is_ascii_hexdigit()));
    out.truncate(MAX_GPG);
    out
}

/// The GPG program git signs with: the user's own `gpg.program`, else git's gpg.
fn gpg_program(user: &Config, tools: &Tools) -> Option<String> {
    let own = user.protected("gpg.openpgp.program").or_else(|| user.protected("gpg.program"));
    own.map(str::to_string).or_else(|| tools.gpg.as_ref().map(|p| p.to_string_lossy().into_owned()))
}

/// What it runs, as a path: a bare name is looked for in git's own folder and the tools'.
fn program_path(program: &str, tools: &Tools) -> Option<std::path::PathBuf> {
    let path = Path::new(program);
    if path.is_absolute() {
        return path.is_file().then(|| path.to_path_buf());
    }
    let name = if cfg!(windows) && path.extension().is_none() { format!("{program}.exe") } else { program.to_string() };
    let beside = [tools.gpg.as_deref(), tools.ssh_keygen.as_deref()];
    let dirs = beside.into_iter().flatten().filter_map(Path::parent);
    dirs.map(|d| d.join(&name)).find(|p| p.is_file())
}

/// Every key a profile can sign with. `ssh`: the user's SSH keys; `user`: the user's own
/// settings.
pub fn candidates(git: &Git, tools: &Tools, cwd: &Path, user: &Config, ssh: &[SshKey]) -> Vec<Candidate> {
    let mut out: Vec<Candidate> = Vec::new();
    for key in ssh.iter().filter(|k| k.public.is_some()) {
        let Some(public) = &key.public else { continue };
        let kind = match key.kind.as_str() {
            "ED25519" => "Ed25519".to_string(),
            other => other.to_string(),
        };
        out.push(Candidate {
            id: key.fingerprint.clone(),
            key: SigningKey { format: SigningFormat::Ssh, value: slashed(public), label: key.name.clone() },
            detail: format!("{kind}, {}", key.fingerprint),
            emails: email_like(&key.comment).into_iter().collect(),
            settings: false,
        });
    }
    for key in gpg_keys(git, tools, cwd, user) {
        let detail = match &key.expires {
            Some(date) => format!("{}, expires {date}", key.name),
            None => key.name.clone(),
        };
        let short: String = key.fingerprint.chars().rev().take(16).collect::<Vec<_>>().into_iter().rev().collect();
        out.push(Candidate {
            id: key.fingerprint.clone(),
            key: SigningKey {
                format: SigningFormat::Openpgp,
                value: key.fingerprint.clone(),
                label: format!("{} {short}", key.name).trim().to_string(),
            },
            detail,
            emails: key.emails,
            settings: false,
        });
    }
    if let Some(value) = user.protected("user.signingkey").filter(|v| !v.is_empty() && !v.contains(['\n', '\0'])) {
        let format = user.protected("gpg.format").map_or(Some(SigningFormat::Openpgp), SigningFormat::parse);
        if let Some(format) = format {
            out.push(Candidate {
                id: SETTINGS.to_string(),
                key: SigningKey { format, value: value.to_string(), label: "From your Git settings".to_string() },
                detail: value.chars().take(60).collect(),
                emails: Vec::new(),
                settings: true,
            });
        }
    }
    out
}

/// An SSH key's comment, when it is an e-mail address.
fn email_like(comment: &str) -> Option<String> {
    let word = comment.split_whitespace().find(|w| w.contains('@'))?;
    Some(word.to_ascii_lowercase()).filter(|w| !w.starts_with('@') && !w.ends_with('@'))
}

/// The GPG keys with a secret half; none when there is no GPG.
pub fn gpg_keys(git: &Git, tools: &Tools, cwd: &Path, user: &Config) -> Vec<GpgKey> {
    let Some(program) = gpg_program(user, tools).and_then(|p| program_path(&p, tools)) else { return Vec::new() };
    let args = ["--batch", "--no-tty", "--list-secret-keys", "--with-colons", "--fixed-list-mode"];
    let invocation = git.tool_invocation(&program, cwd, &args, &[("LC_ALL", "C")], &[]);
    match git.execute(RunSpec::new(invocation, Kind::Net).limit(LOOK_LIMIT)) {
        Ok(out) if out.success() => read_gpg(&text::clean(&out.text())),
        _ => Vec::new(),
    }
}

/// The key that is picked without a question, when exactly one fits: for the machine profile
/// the key of the user's settings; else the only GPG key with the profile's e-mail, the only SSH
/// key whose comment is the e-mail, the only SSH key.
pub fn obvious<'a>(candidates: &'a [Candidate], email: &str, machine: bool) -> Option<&'a Candidate> {
    let one = |found: Vec<&'a Candidate>| match found.as_slice() {
        [one] => Some(*one),
        _ => None,
    };
    let email = email.to_ascii_lowercase();
    let of = |format: SigningFormat| candidates.iter().filter(move |c| !c.settings && c.key.format == format);
    let settings = candidates.iter().find(|c| c.settings).filter(|_| machine);
    settings
        .or_else(|| one(of(SigningFormat::Openpgp).filter(|c| c.emails.contains(&email)).collect()))
        .or_else(|| one(of(SigningFormat::Ssh).filter(|c| c.emails.contains(&email)).collect()))
        .or_else(|| one(of(SigningFormat::Ssh).collect()))
}

/// Why a proof failed: the first line of the program's message.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProbeFailure {
    pub message: String,
}

/// Signs a throwaway text with `key` as git would, in `cwd`. `askpass`: where an SSH key's
/// passphrase is asked.
pub fn probe(
    git: &Git,
    tools: &Tools,
    cwd: &Path,
    user: &Config,
    key: &SigningKey,
    askpass: Option<&Path>,
) -> Result<(), ProbeFailure> {
    let fail = |text: &str| ProbeFailure { message: message(text).lines().next().unwrap_or_default().to_string() };
    if key.value.starts_with('-') || key.value.contains(['\n', '\0']) {
        return Err(fail("not a key"));
    }
    let scratch = tempfile_in(cwd).map_err(|e| fail(&e.to_string()))?;
    let result = match key.format {
        SigningFormat::Ssh => {
            let own = user.protected("gpg.ssh.program").map(str::to_string);
            let program = own.as_deref().and_then(|p| program_path(p, tools)).or_else(|| tools.ssh_keygen.clone());
            let Some(program) = program else { return Err(fail("ssh-keygen is not installed")) };
            // A key itself (`key::ssh-ed25519 …`) is signed with through a file, as git does.
            let file = match key.value.strip_prefix("key::") {
                Some(literal) => {
                    let public = scratch.0.with_extension("pub");
                    std::fs::write(&public, format!("{literal}\n")).map_err(|e| fail(&e.to_string()))?;
                    public.to_string_lossy().into_owned()
                }
                None => expand_home(&key.value, git),
            };
            let text = scratch.0.to_string_lossy().into_owned();
            let askpass_text = askpass.map(|p| p.to_string_lossy().into_owned());
            let mut set: Vec<(&str, &str)> = vec![("SSH_ASKPASS_REQUIRE", "force"), ("DISPLAY", ":0")];
            if let Some(a) = askpass_text.as_deref() {
                set.push(("SSH_ASKPASS", a));
            }
            let args = ["-Y", "sign", "-n", "git", "-f", file.as_str(), text.as_str()];
            let invocation = git.tool_invocation(&program, cwd, &args, &set, &["SSH_ASKPASS"]);
            git.execute(RunSpec::new(invocation, Kind::Net).limit(PROBE_LIMIT))
        }
        SigningFormat::Openpgp | SigningFormat::X509 => {
            let program = match key.format {
                SigningFormat::X509 => user.protected("gpg.x509.program").unwrap_or("gpgsm").to_string(),
                _ => match gpg_program(user, tools) {
                    Some(p) => p,
                    None => return Err(fail("GPG is not installed")),
                },
            };
            let Some(program) = program_path(&program, tools) else {
                return Err(fail("the signing program is not installed"));
            };
            let args = ["--status-fd=2", "-bsau", key.value.as_str()];
            let invocation = git.tool_invocation(&program, cwd, &args, &[], &[]);
            git.execute(
                RunSpec::new(invocation, Kind::Net).stdin(b"Monolith signing check\n".to_vec()).limit(PROBE_LIMIT),
            )
        }
    };
    let out = result.map_err(|e| fail(&e.line()))?;
    let signed = out.success()
        && match key.format {
            SigningFormat::Ssh => scratch.0.with_extension("txt.sig").is_file(),
            _ => out.stderr.contains("SIG_CREATED") || !out.stdout.is_empty(),
        };
    if signed {
        Ok(())
    } else {
        Err(fail(if out.stderr.trim().is_empty() { "the key did not sign" } else { &out.stderr }))
    }
}

/// `~/x` as the home folder git sees.
fn expand_home(value: &str, git: &Git) -> String {
    match (value.strip_prefix("~/"), git.home()) {
        (Some(rest), Some(home)) => home.join(crate::native_path(rest)).to_string_lossy().into_owned(),
        _ => value.to_string(),
    }
}

/// A throwaway text in `dir`, gone with the guard (and what was made beside it).
struct Scratch(std::path::PathBuf);

impl Drop for Scratch {
    fn drop(&mut self) {
        for path in [self.0.clone(), self.0.with_extension("txt.sig"), self.0.with_extension("pub")] {
            let _ = std::fs::remove_file(path);
        }
    }
}

fn tempfile_in(dir: &Path) -> std::io::Result<Scratch> {
    std::fs::create_dir_all(dir)?;
    let name = format!(
        "signing-check-{}-{}.txt",
        std::process::id(),
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0)
    );
    let path = dir.join(name);
    std::fs::write(&path, "Monolith signing check\n")?;
    Ok(Scratch(path))
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    const LISTED: &str = "sec:u:255:22:1111111111111111:1700000000:1803859200::u:::scESC:::+:::ed25519:::0:
fpr:::::::::AAAA000011112222333344445555666677778888:
grp:::::::::0000:
uid:u::::1700000000::HASH::Sam Example <Sam@Example.com>::::::::::0:
uid:r::::1700000000::HASH::Old <old@example.com>::::::::::0:
ssb:u:255:18:2222222222222222:1700000000::::::e:::+:::cv25519::
fpr:::::::::BBBB000011112222333344445555666677778888:
sec:e:255:22:3333333333333333:1600000000:1650000000::u:::scESC:::+:::ed25519:::0:
fpr:::::::::CCCC000011112222333344445555666677778888:
uid:e::::1600000000::HASH::Expired <x@example.com>::::::::::0:
sec:u:255:22:4444444444444444:1700000000:::u:::eE:::+:::cv25519:::0:
fpr:::::::::DDDD000011112222333344445555666677778888:
";

    #[test]
    fn gpg_keys_that_can_sign_are_read() {
        let keys = read_gpg(LISTED);
        assert_eq!(keys.len(), 1, "{keys:?}");
        let key = &keys[0];
        assert_eq!(key.fingerprint, "AAAA000011112222333344445555666677778888");
        assert_eq!((key.name.as_str(), key.emails.as_slice()), ("Sam Example", &["sam@example.com".to_string()][..]));
        assert_eq!(key.expires.as_deref(), Some("2027-03-01"));
        assert_eq!(date("0").as_deref(), Some("1970-01-01"));
        assert_eq!(date("951782400").as_deref(), Some("2000-02-29"));
    }

    fn candidate(id: &str, format: SigningFormat, emails: &[&str], settings: bool) -> Candidate {
        Candidate {
            id: id.into(),
            key: SigningKey { format, value: id.into(), label: id.into() },
            detail: String::new(),
            emails: emails.iter().map(|e| (*e).to_string()).collect(),
            settings,
        }
    }

    #[test]
    fn a_key_is_picked_alone_only_when_exactly_one_fits() {
        let ssh = |id: &str, e: &[&str]| candidate(id, SigningFormat::Ssh, e, false);
        let gpg = |id: &str, e: &[&str]| candidate(id, SigningFormat::Openpgp, e, false);
        let settings = candidate(SETTINGS, SigningFormat::Ssh, &[], true);
        let pick = |all: &[Candidate], machine: bool| obvious(all, "Sam@example.com", machine).map(|c| c.id.clone());
        assert_eq!(pick(&[ssh("a", &[]), settings.clone()], true).as_deref(), Some(SETTINGS));
        assert_eq!(pick(&[ssh("a", &[]), settings.clone()], false).as_deref(), Some("a"));
        assert_eq!(pick(&[gpg("g", &["sam@example.com"]), ssh("a", &[]), ssh("b", &[])], false).as_deref(), Some("g"));
        assert_eq!(pick(&[gpg("g", &["sam@example.com"]), gpg("h", &["sam@example.com"])], false), None);
        assert_eq!(pick(&[ssh("a", &["sam@example.com"]), ssh("b", &[])], false).as_deref(), Some("a"));
        assert_eq!(pick(&[ssh("a", &[]), ssh("b", &[])], false), None);
        assert_eq!(pick(&[], false), None);
        assert_eq!(email_like("Sam@Example.com laptop").as_deref(), Some("sam@example.com"));
        assert_eq!(email_like("work laptop"), None);
    }
}
