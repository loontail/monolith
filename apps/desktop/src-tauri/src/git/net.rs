//! The operations that reach a remote, on the user's
//! click, inside [`super::ops`]'s flow: checked, held, the repository's programs asked about, as
//! the repository's identity with Monolith's own prompt for what SSH asks.
//!
//! - **Where a push goes.** The branch's push remote, the repository's, the one it follows, the
//!   only one; else the user chooses (`chooseRemote`). An upstream of another name asks once
//!   (`pushTarget`) and the answer is kept per branch; a host other than the fetch host, or an
//!   address the repository's own rule moved, asks once per host (`pushHost`). A host the
//!   profile is not connected to fails before git starts. The answers of the earlier questions
//!   come along with each later one.
//! - **Replacing a rewritten branch** asks with the commits it replaces, and goes only on a
//!   lease of the commit that was seen and only when that commit was in this branch once.
//! - **Publish** makes the repository on a connected host or takes an address, adds `origin` and
//!   pushes with an upstream. What was made stays when the push fails. Add a remote's **Create
//!   and add** does the same under the name the user gave, and pushes only when the user ticked
//!   it; its **Check access** reads an address with `git ls-remote` and changes nothing.
//! - **A branch that is not checked out** is pushed as HEAD's is, with the same questions. Its pull
//!   fetches what it follows into it only forward (`<src>:<dst>`); one with commits of its own
//!   stays as it is (`diverged`), and nothing else is offered.
//! - Nothing tries again and nothing asks anything but these questions.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use monolith_core::{GitHostId, GitProfileId, HostKind, ProjectId, SignInMethod};
use monolith_git::errors::{FailureCode, Ran, Verdict, classify};
use monolith_git::net::{HeadFetch, PullMode, Push};
use monolith_git::remote_url::{self, RemoteUrl};
use monolith_git::{GitError, ProcessUse, RepoRoots};
use monolith_hosts::HostError;
use monolith_hosts::create::{self, CreateError, NewRepo, Visibility};

use super::invalid;
use super::journal::{Entry, Kind, RefMove};
use super::local::{
    Answers, Ctx, Fail, Outcome, Res, autostashed, done, ended, gone_fail, in_progress, unfinished, untouchable,
};
use super::prompts::Sink;
use super::registry::{self, GitView};
use super::state::{Class, Op, RunningOp, options, set_options};
use super::views::{
    AccessCheck, DiffSource, GitFailure, GitOp, NewRemote, OpAnswer, OpEvent, OpNeed, OpResult, PublishTo, RepoLevel,
    RepoVisibility, SwitchTarget,
};
use crate::git_profiles::hosts::HostApi;
use crate::runtime::{CommandError, Runtime};

/// Subjects a force push lists of what it replaces.
const LISTED: usize = 5;

/// Runs an operation that reaches a remote.
pub fn run(ctx: &Ctx<'_>, op: &GitOp, answers: Answers<'_>) -> Res {
    let (git, dir) = (ctx.git(), ctx.dir());
    match op {
        GitOp::Fetch { remote } => {
            ctx.run(false, |r| git.fetch(dir, remote.as_deref(), r))?;
            done()
        }
        GitOp::Prune { remote } => {
            ctx.run(false, |r| git.prune(dir, remote, r))?;
            done()
        }
        GitOp::Pull => pull(ctx, answers),
        GitOp::Push => push(ctx, &branch_of(ctx)?, answers, false),
        GitOp::ForcePush => push(ctx, &branch_of(ctx)?, answers, true),
        GitOp::BranchPush { name } => push(ctx, name, answers, false),
        GitOp::BranchPull { name } => pull_branch(ctx, name),
        GitOp::Publish => publish(ctx, answers),
        GitOp::RemoteCreate { to } => remote_create(ctx, to),
        GitOp::RemoteBranchDelete { remote, name } => delete_there(ctx, remote, name, "heads", answers),
        GitOp::RemoteTagDelete { remote, name } => delete_there(ctx, remote, name, "tags", answers),
        GitOp::TagPush { remote, name } => {
            known_remote(ctx, remote)?;
            ctx.run(false, |r| git.push_tag(dir, remote, name, r))?;
            done()
        }
        GitOp::SubmoduleUpdate { paths } => {
            ctx.refuse_hidden(paths)?;
            ctx.run(true, |r| git.submodule_update(dir, paths, r))?;
            done()
        }
        GitOp::Download { source } => {
            let objects = objects_of(source);
            ctx.run(false, |r| git.download(dir, &objects, r))?;
            done()
        }
        GitOp::Switch { to: SwitchTarget::Pr { remote, number } } => switch_pr(ctx, remote, *number, answers),
        _ => Err(invalid("not an operation that reaches a remote").into()),
    }
}

/// The newest answer of one kind.
fn answered<'a, T>(answers: Answers<'a>, of: impl Fn(&'a OpAnswer) -> Option<T>) -> Option<T> {
    answers.0.iter().rev().find_map(of)
}

/// HEAD's branch; an operation of a branch refuses a detached HEAD.
fn branch_of(ctx: &Ctx<'_>) -> Result<String, Fail> {
    ctx.head()?.branch.ok_or_else(|| invalid("not on a branch").into())
}

fn remote_names(ctx: &Ctx<'_>) -> Vec<String> {
    remote_url::remotes(&ctx.o.checkout.config).into_iter().map(|r| r.name).collect()
}

fn known_remote(ctx: &Ctx<'_>, remote: &str) -> Result<(), Fail> {
    if remote_names(ctx).iter().any(|n| n == remote) { Ok(()) } else { Err(invalid("no such remote").into()) }
}

/// What a branch follows: its remote and the ref there (`refs/heads/main`, or a pull request's
/// head `refs/pull/57/head`).
fn upstream_of(ctx: &Ctx<'_>, branch: &str) -> Option<(String, String)> {
    let config = &ctx.o.checkout.config;
    let remote = config.get(&format!("branch.{branch}.remote"))?.to_string();
    let merge = config.get(&format!("branch.{branch}.merge"))?;
    Some((remote, merge.to_string()))
}

/// A ref of a remote as its name says it: a branch by its own name, another ref whole.
fn short(full: &str) -> &str {
    full.strip_prefix("refs/heads/").unwrap_or(full)
}

// ---- Pull ----

fn pull(ctx: &Ctx<'_>, answers: Answers<'_>) -> Res {
    if let Some(state) = in_progress(ctx)? {
        return Err(unfinished(&state).into());
    }
    let branch = branch_of(ctx)?;
    let Some((remote, from)) = upstream_of(ctx, &branch) else {
        return Err(invalid("the branch has no upstream").into());
    };
    let config = &ctx.o.checkout.config;
    // The branch's own rule wins over the setting.
    let rule = format!("branch.{branch}.rebase");
    let mode = if config.bool(&rule).is_some() || config.get(&rule).is_some() {
        PullMode::Branch
    } else {
        match ctx.rt.store.setting_get(crate::settings::SettingKey::GitPull.as_str()).ok().flatten() {
            Some(v) if v.as_str() == Some("merge") => PullMode::Merge,
            _ => PullMode::Rebase,
        }
    };
    let how = mode.how(config, &branch)?;
    if how.rebases() {
        untouchable(ctx)?;
    }
    let label = format!("{remote}/{}", short(&from));
    let roots = &ctx.o.checkout.roots;
    // The files stay as they are while git reaches the remote; the changes are put aside only
    // while what it fetched comes in.
    let fetched = ctx.run(false, |r| ctx.git().pull_fetch(roots, &remote, r))?;
    let before = ctx.head()?;
    autostashed(ctx, answers, &label, how.rebases(), || {
        let end = ctx.run(false, |r| ctx.git().pull_in(roots, how, &fetched, r))?;
        ended(ctx, Kind::Pull, &label, before.clone(), end)
    })
}

/// Pull of a branch that is not checked out: what it follows on its remote, fetched into it, as
/// long as it only goes forward. One with commits of its own stays as it is, and the failure says
/// so; nothing else is offered. Undo takes it back, as a fast-forward.
fn pull_branch(ctx: &Ctx<'_>, name: &str) -> Res {
    let head = ctx.head()?;
    // HEAD's own brings the files along: that is Pull, which holds the index.
    if head.branch.as_deref() == Some(name) {
        return Err(invalid("the branch is checked out here: pull it").into());
    }
    let Some((remote, from)) = upstream_of(ctx, name) else {
        return Err(invalid("the branch has no upstream").into());
    };
    // A branch that follows one of this repository goes forward without a remote.
    known_remote(ctx, &remote)?;
    let (git, dir) = (ctx.git(), ctx.dir());
    let full = format!("refs/heads/{name}");
    let before = git.ref_oid(dir, &full)?.ok_or_else(|| gone_fail(name))?;
    let upstream = format!("{remote}/{}", short(&from));
    match ctx.run(false, |r| git.fetch_forward(dir, &remote, &from, name, r))? {
        HeadFetch::Kept => {
            let line = format!("{name} has commits {upstream} does not have");
            Err(Fail::Code { code: FailureCode::Diverged, files: vec![upstream], line })
        }
        HeadFetch::Moved => {
            let after = git.ref_oid(dir, &full)?;
            if after.as_deref() != Some(before.as_str()) {
                let mut entry = Entry::moved(name, head.clone(), head);
                entry.refs = vec![RefMove { name: full, before: Some(before), after }];
                ctx.record(Kind::Forward, &entry);
            }
            done()
        }
    }
}

// ---- Push ----

/// Where a branch's push goes.
struct Target {
    remote: String,
    to: String,
    set_upstream: bool,
}

/// The remote of `remembered` (`remote/branch`): the longest known remote it starts with.
fn remembered_remote<'a>(names: &'a [String], remembered: &str) -> Option<&'a String> {
    names.iter().filter(|n| remembered.starts_with(&format!("{n}/"))).max_by_key(|n| n.len())
}

/// Where the branch goes, or the question that says it.
fn target(ctx: &Ctx<'_>, branch: &str, answers: Answers<'_>) -> Result<Result<Target, OpNeed>, Fail> {
    let names = remote_names(ctx);
    if names.is_empty() {
        return Err(invalid("there is no remote: publish the repository").into());
    }
    let roots = &ctx.o.checkout.roots;
    let config = &ctx.o.checkout.config;
    let of_branch = |what: &str| config.get(&format!("branch.{branch}.{what}"));
    let configured = [of_branch("pushremote"), config.get("remote.pushdefault"), of_branch("remote")]
        .into_iter()
        .flatten()
        .find(|n| names.iter().any(|x| x == n))
        .map(str::to_string);
    let remembered = options(ctx.rt, roots).push_to.get(branch).cloned();
    let chosen = answered(answers, |a| match a {
        OpAnswer::Remote { name } => Some(name),
        _ => None,
    });
    let remote = match chosen {
        Some(name) if names.contains(name) => {
            // Kept: the next push goes there without asking.
            let chosen = format!("{name}/{branch}");
            set_options(ctx.rt, roots, |o| drop(o.push_to.insert(branch.to_string(), chosen)));
            Some(name.clone())
        }
        _ => configured
            .or_else(|| remembered.as_deref().and_then(|r| remembered_remote(&names, r)).cloned())
            .or_else(|| names.first().filter(|_| names.len() == 1).cloned()),
    };
    let Some(remote) = remote else { return Ok(Err(OpNeed::ChooseRemote { remotes: names })) };
    let upstream = upstream_of(ctx, branch);
    // Only a branch there can be pushed to: a pull request's head is the host's own.
    let follows = upstream.as_ref().filter(|(r, _)| *r == remote).and_then(|(_, m)| m.strip_prefix("refs/heads/"));
    let follows = follows.map(str::to_string);
    let new = format!("{remote}/{branch}");
    let prefix = format!("{remote}/");
    let picked = answered(answers, |a| match a {
        OpAnswer::Target { name } => Some(name),
        _ => None,
    });
    let to = match picked {
        Some(name) => {
            let theirs = follows.as_ref().map(|b| format!("{remote}/{b}"));
            if *name != new && Some(name) != theirs.as_ref() {
                return Err(invalid("not where the branch can go").into());
            }
            set_options(ctx.rt, roots, |o| drop(o.push_to.insert(branch.to_string(), name.clone())));
            name.strip_prefix(&prefix).unwrap_or(branch).to_string()
        }
        _ => match (remembered.as_deref().and_then(|r| r.strip_prefix(&prefix)), &follows) {
            (Some(to), _) => to.to_string(),
            (None, Some(up)) if up == branch => up.clone(),
            (None, Some(up)) => {
                return Ok(Err(OpNeed::PushTarget { options: vec![new, format!("{remote}/{up}")] }));
            }
            (None, None) => branch.to_string(),
        },
    };
    Ok(Ok(Target { remote, to, set_upstream: upstream.is_none() }))
}

/// A push to another host than fetches come from, or to an address a rule of the repository
/// moved: asked once per host. One that the profile is not connected to fails here.
fn host_check(ctx: &Ctx<'_>, remote: &str, answers: Answers<'_>) -> Result<Option<OpNeed>, Fail> {
    let Some(plan) = ctx.rt.git_identities.push_plan_to(ctx.git(), &ctx.o.checkout, remote) else { return Ok(None) };
    let host = plan.host.clone().unwrap_or_default();
    if plan.refusal().is_some() {
        let line = format!("{host} is not connected to the repository's Git profile");
        return Err(Fail::Code { code: FailureCode::HostNotConnected, files: vec![host], line });
    }
    if !(plan.differs() || plan.rewritten) {
        return Ok(None);
    }
    let roots = &ctx.o.checkout.roots;
    if options(ctx.rt, roots).push_hosts.iter().any(|h| h.eq_ignore_ascii_case(&host)) {
        return Ok(None);
    }
    let allowed = answered(answers, |a| match a {
        OpAnswer::Host { host } => Some(host),
        _ => None,
    });
    if allowed.is_some_and(|h| h.eq_ignore_ascii_case(&host)) {
        set_options(ctx.rt, roots, |o| o.push_hosts.push(host.clone()));
        return Ok(None);
    }
    Ok(Some(OpNeed::PushHost { host, fetch_host: plan.fetch_host, address: plan.address, rewritten: plan.rewritten }))
}

/// Pushes `branch`, HEAD's or one that is not checked out, the same way: where it goes is asked as
/// for HEAD's, and one without an upstream is published with one.
fn push(ctx: &Ctx<'_>, branch: &str, answers: Answers<'_>, force: bool) -> Res {
    let (git, dir) = (ctx.git(), ctx.dir());
    let tip = match ctx.head()? {
        head if head.branch.as_deref() == Some(branch) => head.oid,
        _ => Some(git.ref_oid(dir, &format!("refs/heads/{branch}"))?.ok_or_else(|| gone_fail(branch))?),
    };
    let Some(tip) = tip else {
        return Err(CommandError::refused("noCommits", "there is no commit yet").into());
    };
    let target = match target(ctx, branch, answers)? {
        Ok(t) => t,
        Err(need) => return Ok(Outcome::Need(need)),
    };
    if let Some(need) = host_check(ctx, &target.remote, answers)? {
        return Ok(Outcome::Need(need));
    }
    let lease = if force {
        let tracked = format!("refs/remotes/{}/{}", target.remote, target.to);
        let theirs = git.commit_of(dir, &tracked)?;
        match theirs {
            // Nothing there to replace: a plain push.
            None => None,
            Some(theirs) => {
                // Only what this branch had once, else it is theirs to pull first.
                if !git.rewritten(dir, branch, &theirs)? {
                    let line = format!("{}/{} has commits you do not have", target.remote, target.to);
                    let upstream = format!("{}/{}", target.remote, target.to);
                    return Err(Fail::Code { code: FailureCode::Behind, files: vec![upstream], line });
                }
                let leased = answered(answers, |a| match a {
                    OpAnswer::Force { expected } => Some(expected.clone()),
                    _ => None,
                });
                match leased {
                    Some(expected) => Some(expected),
                    None => {
                        let (theirs_only, more) = git.only_in(dir, &tip, &theirs, LISTED)?;
                        let default = git.remote_head(dir, &target.remote)?;
                        return Ok(Outcome::Need(OpNeed::ForcePush {
                            upstream: format!("{}/{}", target.remote, target.to),
                            expected: theirs,
                            theirs: theirs_only,
                            more,
                            is_default: default.as_deref() == Some(target.to.as_str()),
                        }));
                    }
                }
            }
        }
    } else {
        None
    };
    let push = Push {
        remote: &target.remote,
        branch,
        to: &target.to,
        set_upstream: target.set_upstream,
        lease: lease.as_deref(),
    };
    ctx.run(false, |r| git.push(dir, &push, r))?;
    done()
}

// ---- Publish ----

/// The address a new repository on a host is reached at: SSH where the profile signs in to that
/// host with a key, else https.
fn made_address(ctx: &Ctx<'_>, host_id: &GitHostId, made: &create::Created) -> String {
    let who = ctx.rt.git_identities.who(ctx.git(), &ctx.o.checkout);
    let hosts = who.act.map(|a| a.hosts).unwrap_or_default();
    let of = hosts.iter().find(|h| h.id == *host_id);
    let keyed = of.is_some_and(|this| {
        hosts.iter().any(|h| h.method == SignInMethod::SshKey && h.address.eq_ignore_ascii_case(&this.address))
    });
    match (&made.ssh, keyed) {
        (Some(ssh), true) => ssh.clone(),
        _ => made.https.clone(),
    }
}

/// A host's refusal in the words the Publish dialog and the strip know.
fn host_fail(e: &CreateError) -> Fail {
    let line = e.to_string();
    match e {
        CreateError::Host(HostError::Unauthorized) => {
            Fail::Code { code: FailureCode::AuthDenied, files: Vec::new(), line }
        }
        CreateError::Host(HostError::Unreachable | HostError::Timeout) => {
            Fail::Code { code: FailureCode::HostUnreachable, files: Vec::new(), line }
        }
        CreateError::Host(HostError::Tls) => Fail::Code { code: FailureCode::TlsFailed, files: Vec::new(), line },
        e => Fail::Host { code: e.code(), subject: None, line },
    }
}

/// Makes the repository on a host of the repository's profile.
fn create_on_host(ctx: &Ctx<'_>, host_id: &GitHostId, new: &NewRepo<'_>) -> Result<create::Created, Fail> {
    if !create::valid_name(new.name) {
        return Err(invalid("not a repository's name").into());
    }
    let ids = ctx.rt.git_identities.who(ctx.git(), &ctx.o.checkout).act.map(|a| a.hosts).unwrap_or_default();
    if !ids.iter().any(|h| h.id == *host_id) {
        return Err(invalid("not a host of the repository's Git profile").into());
    }
    let host = ctx.rt.git_identities.host(host_id)?;
    let login = host.username.clone().unwrap_or_default();
    let made = ctx.rt.git_identities.api(ctx.git(), host_id, |api| match api {
        HostApi::Https { client, auth, .. } => create::create(client, host.kind, &host.address, &login, new, &auth),
        HostApi::Cli { cli, host: at } => create_by_cli(&cli, &at, host.kind, &login, new),
    });
    let made = match made {
        Ok(made) => made,
        Err(e) if e.code.as_deref() == Some("hostScope") => Err(CreateError::CannotCreate),
        Err(e) if e.code.as_deref() == Some("authNeeded") => Err(CreateError::Host(HostError::Unauthorized)),
        Err(e) => return Err(e.into()),
    };
    let made = made.map_err(|e| host_fail(&e))?;
    tracing::info!(host = %host.id, "a repository was made on a host");
    Ok(made)
}

/// The same through gh or glab, signed in as the profile's folder.
fn create_by_cli(
    cli: &monolith_git::clis::Cli<'_>,
    at: &str,
    kind: HostKind,
    login: &str,
    new: &NewRepo<'_>,
) -> Result<create::Created, CreateError> {
    let namespace = if kind == HostKind::Gitlab && !new.owner.eq_ignore_ascii_case(login) {
        let found = cli.api(at, &create::namespace_request(new.owner)).map_err(|_| HostError::Unreachable)?;
        let found: serde_json::Value = serde_json::from_slice(&found).map_err(|_| HostError::Answer)?;
        Some(found.get("id").and_then(serde_json::Value::as_u64).ok_or(HostError::Answer)?)
    } else {
        None
    };
    let request = create::create_request(kind, at, login, new, namespace).ok_or(CreateError::CannotCreate)?;
    let body = serde_json::to_vec(&request.body.unwrap_or_default()).map_err(|_| HostError::Invalid)?;
    let (took, answer) = cli.post(at, &request.path, &body).map_err(|_| HostError::Unreachable)?;
    let said = String::from_utf8_lossy(&answer).into_owned();
    if !took {
        return Err(if create::name_taken(kind, None, &said) {
            CreateError::NameTaken
        } else {
            CreateError::CannotCreate
        });
    }
    let json: serde_json::Value = serde_json::from_str(&said).map_err(|_| HostError::Answer)?;
    Ok(create::parse_created(kind, at, &json)?)
}

fn publish(ctx: &Ctx<'_>, answers: Answers<'_>) -> Res {
    if !remote_names(ctx).is_empty() {
        return Err(invalid("the repository has a remote: push it").into());
    }
    let branch = branch_of(ctx)?;
    if ctx.head()?.oid.is_none() {
        return Err(CommandError::refused("noCommits", "there is no commit yet").into());
    }
    let to = answered(answers, |a| match a {
        OpAnswer::Publish { to } => Some(to),
        _ => None,
    });
    let Some(to) = to else { return Ok(Outcome::Need(OpNeed::Publish)) };
    let address = match to {
        PublishTo::Address { address } => address.clone(),
        PublishTo::Host { host_id, owner, name, private } => {
            let visibility = if *private { Visibility::Private } else { Visibility::Public };
            let new = NewRepo { owner, name, visibility, description: "" };
            made_address(ctx, host_id, &create_on_host(ctx, host_id, &new)?)
        }
    };
    let (git, dir) = (ctx.git(), ctx.dir());
    ctx.run(false, |r| git.remote_add(dir, "origin", &address, r))?;
    // From here what was made stays, also when the push fails.
    push_to_new(ctx, "origin", &branch)
}

/// Pushes `branch` to a remote that was just added, and follows it there.
fn push_to_new(ctx: &Ctx<'_>, remote: &str, branch: &str) -> Res {
    let (git, dir) = (ctx.git(), ctx.dir());
    let reopened = ctx.view.open(ctx.rt, ctx.repo)?;
    if let Some(plan) = ctx.rt.git_identities.push_plan_to(git, &reopened.checkout, remote)
        && plan.refusal().is_some()
    {
        let host = plan.host.unwrap_or_default();
        let line = format!("{host} is not connected to the repository's Git profile");
        return Err(Fail::Code { code: FailureCode::HostNotConnected, files: vec![host], line });
    }
    // Its sign-in is of the new remote's address: as the repository is now, with this
    // operation's prompt.
    let mut identity = ctx.rt.git.identity(git, &reopened.checkout.roots, ProcessUse::Network)?;
    identity.env.extend(ctx.identity.env.iter().filter(|(name, _)| name == monolith_relay::ENV).cloned());
    let push = Push { remote, branch, to: branch, set_upstream: true, lease: None };
    ctx.run_as(&identity, false, |r| git.push(dir, &push, r))?;
    done()
}

/// Add a remote's "Create and add": makes the repository on a host of the repository's profile,
/// adds it as `to.remote`, and pushes HEAD's branch there when the user ticked it. What was made
/// stays when a later step fails.
fn remote_create(ctx: &Ctx<'_>, to: &NewRemote) -> Res {
    if remote_names(ctx).contains(&to.remote) {
        return Err(CommandError::refused("remoteExists", "there is a remote of this name").into());
    }
    let branch = if to.push {
        let branch = branch_of(ctx)?;
        if ctx.head()?.oid.is_none() {
            return Err(CommandError::refused("noCommits", "there is no commit yet").into());
        }
        Some(branch)
    } else {
        None
    };
    let visibility = match to.visibility {
        Some(RepoVisibility::Public) => Visibility::Public,
        Some(RepoVisibility::Internal) => Visibility::Internal,
        Some(RepoVisibility::Private) | None => Visibility::Private,
    };
    let new = NewRepo { owner: &to.owner, name: &to.name, visibility, description: to.description.trim() };
    let made = create_on_host(ctx, &to.host_id, &new)?;
    let address = match (&made.ssh, to.ssh) {
        (Some(ssh), true) => ssh.clone(),
        _ => made.https.clone(),
    };
    let (git, dir) = (ctx.git(), ctx.dir());
    ctx.run(false, |r| git.remote_add(dir, &to.remote, &address, r))?;
    match branch {
        Some(branch) => push_to_new(ctx, &to.remote, &branch),
        None => done(),
    }
}

// ---- Names on a remote ----

fn delete_there(ctx: &Ctx<'_>, remote: &str, name: &str, kind: &str, answers: Answers<'_>) -> Res {
    known_remote(ctx, remote)?;
    if !answers.yes() {
        return Ok(Outcome::Need(OpNeed::RemoteDelete { remote: remote.to_string(), name: name.to_string() }));
    }
    let full = format!("refs/{kind}/{name}");
    ctx.run(false, |r| ctx.git().push_delete(ctx.dir(), remote, &full, r))?;
    done()
}

// ---- Pull requests ----

fn switch_pr(ctx: &Ctx<'_>, remote: &str, number: u32, answers: Answers<'_>) -> Res {
    let Some((pr, kind)) = super::prs::cached(ctx.rt, &ctx.o.checkout, remote, number) else {
        return Err(CommandError::refused("gone", "this pull request is not listed any more").into());
    };
    known_remote(ctx, &pr.remote)?;
    let (git, dir) = (ctx.git(), ctx.dir());
    if pr.same_repository {
        ctx.run(false, |r| git.fetch(dir, Some(&pr.remote), r))?;
        let to = SwitchTarget::Remote { remote: pr.remote.clone(), name: pr.branch.clone() };
        return super::local::switch(ctx, &to, answers);
    }
    // Their requests of another repository are nowhere in this one.
    let Some(src) = super::prs::head_of(kind, number) else {
        return Err(invalid("this pull request is of another repository").into());
    };
    let local = super::prs::branch_for(&pr.remote, number);
    let before = ctx.head()?;
    if before.branch.as_deref() == Some(local.as_str()) {
        // Checked out already: what is new of it comes with a pull.
        return done();
    }
    // A branch with commits of the user's own on it is checked out as it is: what is new of the
    // request comes with a pull, as the branch follows its head.
    ctx.run(false, |r| git.fetch_into(dir, &pr.remote, &src, &local, r))?;
    let to = SwitchTarget::Local { name: local };
    super::local::switch(ctx, &to, answers)
}

// ---- What a partial clone left out ----

/// The objects a diff reads.
fn objects_of(source: &DiffSource) -> Vec<String> {
    let at = |rev: &str, path: &str| format!("{rev}:{path}");
    match source {
        DiffSource::Work { path, from } => vec![at("HEAD", from.as_deref().unwrap_or(path))],
        DiffSource::Conflict { path } => vec![at("HEAD", path), at("", path)],
        DiffSource::Unstaged { path, .. } => vec![at("", path)],
        DiffSource::Staged { path, from } => vec![at("", path), at("HEAD", from.as_deref().unwrap_or(path))],
        DiffSource::Untracked { .. } => Vec::new(),
        DiffSource::Commit { id, path, from } => {
            vec![at(id, path), format!("{id}^:{}", from.as_deref().unwrap_or(path))]
        }
        DiffSource::Range { oldest, id, path, from } => {
            vec![at(id, path), format!("{oldest}^:{}", from.as_deref().unwrap_or(path))]
        }
        DiffSource::Stash { oid, path, from } => {
            vec![at(oid, path), format!("{oid}^:{}", from.as_deref().unwrap_or(path))]
        }
    }
}

// ---- Clone ----

/// The folder a clone of `url` makes in `folder`: the folder itself while it is empty (`.`),
/// else a new one named after the repository. `None` when that name is taken.
pub(super) fn clone_target(folder: &Path, url: &str) -> Result<(String, PathBuf, bool), CommandError> {
    let empty = std::fs::read_dir(folder).map_err(|_| CommandError::refused("gone", "the project folder is gone"))?;
    if empty.count() == 0 {
        return Ok((".".to_string(), folder.to_path_buf(), false));
    }
    let name = clone_name(url);
    let target = folder.join(&name);
    if std::fs::symlink_metadata(&target).is_ok() {
        return Err(CommandError::refused("nameTaken", format!("there is already a folder named {name}")));
    }
    Ok((name, target, true))
}

/// What the address calls the repository, as a folder's name.
pub(super) fn clone_name(url: &str) -> String {
    let path = RemoteUrl::parse(url).path;
    let last = path.trim_end_matches(['/', '\\']).rsplit(['/', '\\', ':']).next().unwrap_or_default();
    let last = last.strip_suffix(".git").unwrap_or(last);
    let name: String = last.chars().map(|c| if c.is_control() || r#"<>:"|?*"#.contains(c) { '-' } else { c }).collect();
    let name = name.trim_matches(['.', ' ']).to_string();
    if name.is_empty() || !monolith_git::checks::plain_path(&name) { "repository".to_string() } else { name }
}

/// Takes away what a stopped clone made: the folder it made, or what it put into an empty one.
/// Git's own files are read-only; a link is removed as a link.
fn remove_made(target: &Path, made_folder: bool) {
    fn writable(path: &Path) {
        let Ok(meta) = std::fs::symlink_metadata(path) else { return };
        if meta.file_type().is_symlink() {
            return;
        }
        if meta.is_dir() {
            for e in std::fs::read_dir(path).into_iter().flatten().flatten() {
                writable(&e.path());
            }
        } else {
            let mut rights = meta.permissions();
            #[allow(clippy::permissions_set_readonly_false)]
            rights.set_readonly(false);
            let _ = std::fs::set_permissions(path, rights);
        }
    }
    let gone = |path: &Path| {
        let meta = std::fs::symlink_metadata(path)?;
        if meta.is_dir() && !meta.file_type().is_symlink() {
            std::fs::remove_dir_all(path)
        } else {
            std::fs::remove_file(path).or_else(|_| std::fs::remove_dir(path))
        }
    };
    let entries: Vec<PathBuf> = if made_folder {
        vec![target.to_path_buf()]
    } else {
        std::fs::read_dir(target).into_iter().flatten().flatten().map(|e| e.path()).collect()
    };
    for entry in entries {
        // What git's processes still held a moment ago is let go of soon.
        for attempt in 0..20 {
            writable(&entry);
            match gone(&entry) {
                Ok(()) => break,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => break,
                Err(e) if attempt == 19 => tracing::warn!(error = %e, "what a stopped clone made is left"),
                Err(_) => std::thread::sleep(std::time::Duration::from_millis(100)),
            }
        }
    }
}

/// Clones `url` into the project's folder, as `profile` or the profile a new repository of
/// the project gets; the new repository has that profile at once.
pub(super) fn clone(
    rt: &Arc<Runtime>,
    view: &Arc<GitView>,
    project: &ProjectId,
    url: &str,
    profile: Option<&GitProfileId>,
    events: &Sink,
) -> Result<OpResult, CommandError> {
    let row = super::project_of(rt, project)?;
    crate::workspace::refresh_rules(rt, &view.ws, &rt.adapter.config().paths)?;
    let folder = super::folders::folder_of(view, &row)?;
    let git = rt.git.git(rt)?;
    let (into, target, made_folder) = clone_target(&folder, url)?;
    let act = match profile {
        Some(id) => Some(
            rt.git_identities
                .acts()?
                .into_iter()
                .find(|a| a.profile.id == *id)
                .ok_or_else(|| CommandError::not_found(format!("no Git profile {id}")))?,
        ),
        None => rt.git_identities.for_clone_of(project, url),
    };
    let mut identity = rt.git_identities.for_clone(&git, act.as_ref(), url)?;
    let dot_git = target.join(".git");
    let roots = RepoRoots { top_level: target.clone(), git_dir: dot_git.clone(), common_dir: dot_git };
    let _held = rt.git.begin(&roots, &[Class::Index, Class::Net])?;
    let running = rt.git.ops().start();
    events(OpEvent::Started { id: running.id, cancellable: true });
    let _prompt = match rt.git.prompts().open(running.id, Arc::clone(events)) {
        Ok(session) => {
            identity.env.push(session.env());
            Some(session)
        }
        Err(e) => {
            tracing::warn!(error = %e, "SSH asks nothing for this clone");
            None
        }
    };
    let listener = Heard(events);
    let op = Op { name: "clone", repo: "", roots: &roots, own_locks: false };
    let cloned =
        rt.git.step(&git, &op, &running, &identity, Some(&listener), |r| git.clone_repo(&folder, url, &into, r));
    match cloned {
        Ok(()) => {}
        Err(GitError::Cancelled { .. }) => {
            remove_made(&target, made_folder);
            return Err(CommandError::refused("cancelled", "the clone was cancelled; nothing of it is left"));
        }
        Err(e) => {
            // Git takes back what it made when it fails by itself; a killed one cannot.
            if std::fs::symlink_metadata(&roots.git_dir).is_ok() {
                remove_made(&target, made_folder);
            }
            let failure = clone_failure(&e, &running);
            if let Some(code) = FailureCode::ALL.into_iter().find(|c| c.as_str() == failure.code) {
                tracing::info!(code = code.as_str(), "a clone failed");
            }
            return Ok(OpResult::Failed { failure, detail: None });
        }
    }
    if let Some(act) = &act {
        rt.git_identities.cloned(&git, act, &target);
    }
    let list = registry::scan_now(rt, view, project)?;
    let found = list.repos.iter().find(|r| monolith_git::same_path(Path::new(&r.path), &target)).map(|r| r.id.clone());
    let Some(id) = found else {
        return Err(CommandError::refused("gone", "the clone is not where it was made"));
    };
    let o = view.open(rt, &id)?;
    let detail = super::read::detail(rt, view, &o, RepoLevel::Full)?;
    Ok(OpResult::Done { detail, refs_moved: true, note: None })
}

/// Check access of Add a remote: `git ls-remote` of `url` as the repository's Git profile would
/// reach it once it is a remote, with this run's prompt for what SSH asks. Nothing changes here or
/// there; only the user's click runs it.
pub(super) fn check_access(
    rt: &Arc<Runtime>,
    view: &Arc<GitView>,
    repo: &str,
    url: &str,
    events: &Sink,
) -> Result<AccessCheck, CommandError> {
    let o = view.open(rt, repo)?;
    let git = Arc::clone(&o.git);
    let act = rt.git_identities.who(&git, &o.checkout).act;
    let mut identity = rt.git_identities.for_clone(&git, act.as_ref(), url)?;
    let running = rt.git.ops().start();
    events(OpEvent::Started { id: running.id, cancellable: true });
    let _prompt = match rt.git.prompts().open(running.id, Arc::clone(events)) {
        Ok(session) => {
            identity.env.push(session.env());
            Some(session)
        }
        Err(e) => {
            tracing::warn!(error = %e, "SSH asks nothing for this check");
            None
        }
    };
    let op = Op { name: "checkAccess", repo, roots: &o.checkout.roots, own_locks: false };
    match rt.git.step(&git, &op, &running, &identity, None, |r| git.ls_remote(o.dir(), url, r)) {
        Ok(heads) => {
            Ok(AccessCheck::Reachable { branches: u32::try_from(heads.branches).unwrap_or(u32::MAX), head: heads.head })
        }
        Err(GitError::Cancelled { .. }) => Err(CommandError::refused("cancelled", "the check was cancelled")),
        Err(GitError::Invalid(why)) => Err(invalid(&why)),
        Err(e) => Ok(AccessCheck::Failed { failure: clone_failure(&e, &running) }),
    }
}

/// What a clone or a check said, as the dialog says it.
fn clone_failure(e: &GitError, running: &RunningOp<'_>) -> GitFailure {
    let (code, subject, files) = match e {
        GitError::Failed { stderr, .. } => match classify(&Ran { stderr, ..Ran::default() }) {
            Verdict::Failed(f) => (f.code.as_str().to_string(), f.subject, f.files),
            Verdict::Overwritten { files, .. } => ("failed".to_string(), None, files),
        },
        GitError::Timeout(_) => ("timeout".to_string(), None, Vec::new()),
        _ => ("failed".to_string(), None, Vec::new()),
    };
    GitFailure { code, subject, files, line: e.line(), output: running.has_output(), op: running.id }
}

/// Hands what a clone says about its progress to the dialog.
struct Heard<'a>(&'a Sink);

impl monolith_git::Listener for Heard<'_> {
    fn progress(&self, progress: monolith_git::progress::Progress) {
        use monolith_git::progress::Progress as P;
        (self.0)(match progress {
            P::Phase { phase, percent } => OpEvent::Progress { phase: Some(phase), percent: Some(percent), line: None },
            P::Line(line) => OpEvent::Progress { phase: None, percent: None, line: Some(line) },
        });
    }

    fn ran(&self, _: &monolith_git::RunOut) {}
}

/// Tests: what a change of the journal's kinds is called.
#[cfg(test)]
pub(super) fn pull_kind() -> &'static str {
    Kind::Pull.as_str()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_remembered_target_names_its_remote_by_the_longest_name() {
        let names = vec!["origin".to_string(), "origin/x".to_string(), "up".to_string()];
        assert_eq!(remembered_remote(&names, "origin/x/main").map(String::as_str), Some("origin/x"));
        assert_eq!(remembered_remote(&names, "origin/main").map(String::as_str), Some("origin"));
        assert_eq!(remembered_remote(&names, "other/main"), None);
    }

    #[test]
    fn a_download_reads_the_objects_of_both_sides() {
        let id = "a".repeat(40);
        let commit = DiffSource::Commit { id: id.clone(), path: "b.txt".into(), from: Some("a.txt".into()) };
        assert_eq!(objects_of(&commit), [format!("{id}:b.txt"), format!("{id}^:a.txt")]);
        let old = "b".repeat(40);
        let range = DiffSource::Range { oldest: old.clone(), id: id.clone(), path: "b.txt".into(), from: None };
        assert_eq!(objects_of(&range), [format!("{id}:b.txt"), format!("{old}^:b.txt")]);
        let staged = DiffSource::Staged { path: "x".into(), from: None };
        assert_eq!(objects_of(&staged), [":x", "HEAD:x"]);
        assert!(objects_of(&DiffSource::Untracked { path: "x".into() }).is_empty());
        assert_eq!(pull_kind(), "pull");
    }
}
