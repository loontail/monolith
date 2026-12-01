//! The servers on this machine that belong to the user's projects:
//! what listens, joined with what Monolith's chats and shells started, then with the
//! programs of the same user that name a project's folder.
//!
//! Nothing is connected to: a server may be one that answers its first visitor only (a sign-in's
//! callback). No name and no path of a process crosses IPC, and none is logged.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex};

use monolith_browser::{Listener, ProcessFacts, listeners, process_facts, process_started};
use monolith_core::ProjectId;
use monolith_store::path_key;
use serde::Serialize;
use tauri::{AppHandle, State};

use super::{BrowserState, blocking, engine_error, lock, own_ports};
use crate::runtime::{CommandError, Runtime};
use crate::shells::ShellHost;
use crate::store::StoreHandle;

/// The most servers that are listed.
const MAX_SERVERS: usize = 8;
/// Nothing to open as a page below this port, but the one of the web itself.
const FIRST_PORT: u16 = 1024;
const WEB_PORT: u16 = 80;
/// Databases, queues and tools whose ports are not pages: Docker, SQL Server, MySQL, PostgreSQL,
/// AMQP, Redis, Kafka, memcached, Vite's socket, MongoDB; and the Node inspector's.
const NOT_PAGES: [u16; 11] = [1433, 2375, 2376, 3306, 5432, 5672, 6379, 9092, 11211, 24678, 27017];
const INSPECTORS: std::ops::RangeInclusive<u16> = 9229..=9239;

/// A server of a project.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct LocalServer {
    pub port: u16,
    pub project: ProjectId,
}

/// Processes Monolith started, and the project they were started in, if any.
pub struct Owned {
    pub pids: BTreeSet<u32>,
    pub project: Option<ProjectId>,
}

/// Which listeners are servers of which project. `folders` are the projects' and their worktrees'
/// folders, in the order the projects are listed.
pub fn attribute(
    listeners: &[Listener],
    owned: &[Owned],
    facts: &dyn Fn(u32) -> Option<ProcessFacts>,
    folders: &[(ProjectId, PathBuf)],
    skip_ports: &BTreeSet<u16>,
    skip_pids: &BTreeSet<u32>,
) -> Vec<LocalServer> {
    let folders: Vec<(&ProjectId, String)> = folders.iter().map(|(id, p)| (id, path_key(&lexical(p)))).collect();
    let own = |pid: u32| owned.iter().find(|o| o.project.is_some() && o.pids.contains(&pid))?.project.as_ref();
    let named = |pid: u32| {
        let facts = facts(pid)?;
        let of_program = std::iter::once(facts.image).chain(paths(&facts.command_line));
        // The longest folder of all: a project inside another one is its own.
        of_program.filter_map(|path| folder_of(&folders, &path)).max_by_key(|(_, length)| *length).map(|(id, _)| id)
    };
    // What Monolith started is known; what another program names is a guess.
    let mut found: BTreeMap<u16, (bool, &ProjectId)> = BTreeMap::new();
    for listener in listeners {
        let Listener { port, pid } = *listener;
        if !is_page(port) || skip_ports.contains(&port) || skip_pids.contains(&pid) {
            continue;
        }
        if found.get(&port).is_some_and(|(sure, _)| *sure) {
            continue;
        }
        let project = match own(pid) {
            Some(project) => Some((true, project)),
            None if found.contains_key(&port) => None,
            None => named(pid).map(|project| (false, project)),
        };
        found.extend(project.map(|project| (port, project)));
    }
    let place = |id: &ProjectId| folders.iter().position(|(of, _)| *of == id).unwrap_or(usize::MAX);
    let mut servers: Vec<(usize, LocalServer)> = found
        .into_iter()
        .map(|(port, (_, project))| (place(project), LocalServer { port, project: project.clone() }))
        .collect();
    servers.sort_by_key(|(place, server)| (*place, server.port));
    servers.truncate(MAX_SERVERS);
    servers.into_iter().map(|(_, server)| server).collect()
}

fn is_page(port: u16) -> bool {
    (port >= FIRST_PORT || port == WEB_PORT) && !NOT_PAGES.contains(&port) && !INSPECTORS.contains(&port)
}

/// The project whose folder holds `path`, and how long that folder is.
fn folder_of<'a>(folders: &[(&'a ProjectId, String)], path: &Path) -> Option<(&'a ProjectId, usize)> {
    let path = path_key(&lexical(path));
    let holds = |folder: &str| {
        let rest = path.strip_prefix(folder)?;
        (rest.is_empty() || folder.ends_with(['/', '\\']) || rest.starts_with(['/', '\\'])).then_some(folder.len())
    };
    folders.iter().filter_map(|(id, folder)| Some((*id, holds(folder)?))).max_by_key(|(_, length)| *length)
}

/// Without `.` and `..`, as it is written: a path that leaves a folder again is not in it.
fn lexical(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for part in path.components() {
        match part {
            Component::CurDir => {}
            // Above the root there is nothing.
            Component::ParentDir => drop(out.pop()),
            part => out.push(part),
        }
    }
    out
}

/// The absolute paths in a command line: its words, the values of its options, and file addresses.
fn paths(command_line: &str) -> impl Iterator<Item = PathBuf> {
    let absolute = |text: &str| {
        // A file address with no host: `file:///C:/app` names `C:/app`, and `file:///app` names
        // `/app` where a path starts at the root.
        let path = match text.strip_prefix("file:///") {
            Some(rest) if !Path::new(rest).is_absolute() && !rest.starts_with(['/', '\\']) => &text["file://".len()..],
            Some(rest) => rest,
            None => text,
        };
        let path = Path::new(path);
        path.is_absolute().then(|| path.to_path_buf())
    };
    words(command_line).into_iter().filter_map(move |word| {
        let value = word.split_once('=').map(|(_, value)| value);
        absolute(&word).or_else(|| value.and_then(absolute))
    })
}

/// The words of a command line. Quotes hold a word together, and `\"` is a quote of its own.
fn words(line: &str) -> Vec<String> {
    let mut out = Vec::new();
    let (mut word, mut any, mut quoted) = (String::new(), false, false);
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '\\' if chars.peek() == Some(&'"') => {
                chars.next();
                word.push('"');
                any = true;
            }
            '"' => {
                quoted = !quoted;
                any = true;
            }
            c if c.is_whitespace() && !quoted => {
                if any {
                    out.push(std::mem::take(&mut word));
                }
                any = false;
            }
            c => {
                word.push(c);
                any = true;
            }
        }
    }
    if any {
        out.push(word);
    }
    out
}

/// What is known of the processes that listen, read once for each of them.
#[derive(Default)]
pub struct Processes(Mutex<BTreeMap<u32, ProcessFacts>>);

impl Processes {
    fn facts(&self, pid: u32) -> Option<ProcessFacts> {
        let started = process_started(pid).ok().flatten()?;
        if let Some(known) = lock(&self.0).get(&pid).filter(|f| f.started == started) {
            return Some(known.clone());
        }
        let facts = process_facts(pid).ok().flatten()?;
        lock(&self.0).insert(pid, facts.clone());
        Some(facts)
    }

    /// Those that listen no more are forgotten.
    fn keep(&self, listeners: &[Listener]) {
        lock(&self.0).retain(|pid, _| listeners.iter().any(|l| l.pid == *pid));
    }
}

/// The folders of the projects and their worktrees, the project in view first, then as the projects
/// are listed.
fn folders(store: &StoreHandle, in_view: Option<&ProjectId>) -> Result<Vec<(ProjectId, PathBuf)>, CommandError> {
    let mut projects = store.list_projects()?;
    projects.sort_by_key(|p| in_view != Some(&p.id));
    let worktrees = match store {
        StoreHandle::Sqlite(db) => db.list_worktrees(None, false)?,
        StoreHandle::Memory { .. } => Vec::new(),
    };
    let mut out = Vec::new();
    for project in projects {
        let of_it = worktrees.iter().filter(|w| w.project_id == project.id);
        out.extend(of_it.map(|w| (project.id.clone(), w.path.clone())));
        out.push((project.id, project.path));
    }
    Ok(out)
}

/// What the chats and the shells started.
fn owned(rt: &Runtime, shells: &ShellHost, folders: &[(ProjectId, PathBuf)]) -> Vec<Owned> {
    let chats = rt.sessions.all().into_iter().filter_map(|live| {
        let pids: BTreeSet<u32> = live.chat.process_ids().into_iter().collect();
        if pids.is_empty() {
            return None;
        }
        let project = rt.db().ok()?.get_session(&live.id).ok().flatten()?.project_id;
        Some(Owned { pids, project: Some(project) })
    });
    chats.chain(of_shells(shells, folders)).collect()
}

/// What each shell started belongs to the project whose folder or worktree holds the folder it
/// started in.
fn of_shells(shells: &ShellHost, folders: &[(ProjectId, PathBuf)]) -> Vec<Owned> {
    let keys: Vec<(&ProjectId, String)> = folders.iter().map(|(id, p)| (id, path_key(&lexical(p)))).collect();
    let of = |shell: Arc<crate::shells::Shell>| Owned {
        pids: shell.process_ids().into_iter().collect(),
        project: folder_of(&keys, &shell.cwd).map(|(id, _)| id.clone()),
    };
    shells.all().into_iter().map(of).collect()
}

/// The servers of the user's projects that run now, at most eight: those of the project in view
/// first. Nothing is sent to any of them.
#[tauri::command]
#[specta::specta]
pub async fn browser_local_servers(
    app: AppHandle,
    rt: State<'_, Arc<Runtime>>,
    browser: State<'_, Arc<BrowserState>>,
    shells: State<'_, Arc<ShellHost>>,
    project: Option<ProjectId>,
) -> Result<Vec<LocalServer>, CommandError> {
    let (rt, browser, shells) = (Arc::clone(&rt), Arc::clone(&browser), Arc::clone(&shells));
    blocking(move || {
        let listeners = listeners().map_err(engine_error)?;
        let folders = folders(&browser.store, project.as_ref())?;
        let owned = owned(&rt, &shells, &folders);
        let facts = |pid| browser.processes.facts(pid);
        let servers = attribute(
            &listeners,
            &owned,
            &facts,
            &folders,
            &own_ports(&app, &rt),
            &BTreeSet::from([std::process::id()]),
        );
        browser.processes.keep(&listeners);
        Ok(servers)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn id(text: &str) -> ProjectId {
        ProjectId::new(text)
    }

    fn at(port: u16, pid: u32) -> Listener {
        Listener { port, pid }
    }

    fn server(port: u16, project: &str) -> LocalServer {
        LocalServer { port, project: id(project) }
    }

    fn owned(pids: &[u32], project: Option<&str>) -> Owned {
        Owned { pids: pids.iter().copied().collect(), project: project.map(id) }
    }

    /// An absolute path of this system.
    fn abs(path: &str) -> PathBuf {
        if cfg!(windows) {
            PathBuf::from(format!("C:\\{}", path.replace('/', "\\")))
        } else {
            Path::new("/").join(path)
        }
    }

    fn program(image: &str, command_line: String) -> ProcessFacts {
        ProcessFacts { started: 1, image: abs(image), command_line }
    }

    fn attributed(
        listeners: &[Listener],
        owned: &[Owned],
        programs: &[(u32, ProcessFacts)],
        folders: &[(&str, &str)],
    ) -> Vec<LocalServer> {
        let folders: Vec<_> = folders.iter().map(|(of, path)| (id(of), abs(path))).collect();
        let facts = |pid: u32| programs.iter().find(|(of, _)| *of == pid).map(|(_, f)| f.clone());
        attribute(listeners, owned, &facts, &folders, &BTreeSet::new(), &BTreeSet::new())
    }

    const FOLDERS: [(&str, &str); 3] = [("app", "src/app"), ("app", "trees/app-fix"), ("web", "src/web")];

    #[test]
    fn what_monolith_started_is_the_projects() {
        let by_shell = owned(&[10, 11, 12], Some("app"));
        let by_chat = owned(&[20, 21], Some("web"));
        assert_eq!(
            attributed(&[at(5173, 12), at(8000, 21), at(9000, 99)], &[by_shell, by_chat], &[], &FOLDERS),
            [server(5173, "app"), server(8000, "web")]
        );
        // It is the project's also when the program names another one, and whoever comes first.
        let vite = (12, program("tools/node", format!("node {}", abs("src/web/vite.js").display())));
        let known = || owned(&[12], Some("app"));
        assert_eq!(
            attributed(&[at(5173, 12)], &[known()], std::slice::from_ref(&vite), &FOLDERS),
            [server(5173, "app")]
        );
        let other = (30, program("src/web/server", String::new()));
        assert_eq!(
            attributed(&[at(5173, 30), at(5173, 12)], &[known()], &[other, vite.clone()], &FOLDERS),
            [server(5173, "app")]
        );
        // A shell that was opened outside of every project: the program says it.
        assert_eq!(attributed(&[at(5173, 12)], &[owned(&[12], None)], &[vite], &FOLDERS), [server(5173, "web")]);
    }

    #[test]
    fn another_program_names_a_projects_folder() {
        let node = |args: &str| program("tools/node", format!("node {args}"));
        let (app, fix, web) = (abs("src/app/vite.js"), abs("trees/app-fix/x/y.js"), abs("src/web"));
        let programs = [
            (1, node(&app.display().to_string())),
            (2, node(&format!("--x \"{}\" --y", fix.display()))),
            (3, node(&format!("--root={}", web.display()))),
            (4, program("src/web/target/debug/server", String::new())),
            (5, node(&format!("--import file:///{}", app.display().to_string().trim_start_matches('/')))),
            // Beside, not inside; relative; and out of it again.
            (6, node(&abs("src/application/vite.js").display().to_string())),
            (7, node("src/app/vite.js vite.js .")),
            (8, node(&abs("src/app/../other/vite.js").display().to_string())),
            (9, program("tools/server", String::new())),
        ];
        let listeners: Vec<Listener> = (1..=9).map(|pid| at(4000 + u16::try_from(pid).unwrap(), pid)).collect();
        assert_eq!(
            attributed(&listeners, &[], &programs, &FOLDERS),
            [server(4001, "app"), server(4002, "app"), server(4005, "app"), server(4003, "web"), server(4004, "web")]
        );
        // One that cannot be opened is nobody's.
        assert_eq!(attributed(&listeners, &[], &[], &FOLDERS), []);
    }

    /// A file address names its path: `file:///C:/src/…` on Windows, `file:///src/…` elsewhere.
    #[test]
    fn a_file_address_names_its_path() {
        let named = |line: &str| paths(line).collect::<Vec<_>>();
        let app = abs("src/app/vite.js");
        let address = format!("file:///{}", app.display().to_string().trim_start_matches('/'));
        assert_eq!(named(&format!("node --import {address}")), std::slice::from_ref(&app));
        assert_eq!(named(&format!("node --import={address}")), [app]);
        // A file of another host is none of this machine's.
        assert!(named("node file://server/share/vite.js").is_empty());
    }

    #[test]
    fn the_longest_folder_wins() {
        let folders = [("outer", "src/mono"), ("inner", "src/mono/packages/web")];
        let of = |path: &str| program("tools/node", format!("node {}", abs(path).display()));
        let programs = [(1, of("src/mono/server.js")), (2, of("src/mono/packages/web/server.js"))];
        assert_eq!(
            attributed(&[at(4001, 1), at(4002, 2)], &[], &programs, &folders),
            [server(4001, "outer"), server(4002, "inner")]
        );
        // Also when the program itself is in the outer one.
        let tool = (3, program("src/mono/tools/node", format!("node {}", abs("src/mono/packages/web/x.js").display())));
        assert_eq!(attributed(&[at(4003, 3)], &[], &[tool], &folders), [server(4003, "inner")]);
    }

    /// As the projects are compared (`path_key`): on Windows in any case and with either slash.
    #[cfg(windows)]
    #[test]
    fn paths_compare_as_the_projects_do() {
        let node = |pid, path: &str| (pid, program("tools/node", format!("node {path}")));
        let programs =
            [node(1, r"c:\SRC\App\vite.js"), node(2, "C:/src/app/vite.js"), node(3, r"\\?\C:\src\app\vite.js")];
        assert_eq!(
            attributed(&[at(4001, 1), at(4002, 2), at(4003, 3)], &[], &programs, &FOLDERS),
            [server(4001, "app"), server(4002, "app"), server(4003, "app")]
        );
    }

    #[test]
    fn what_is_no_page_is_left_out() {
        let mine = owned(&[1], Some("app"));
        let listeners: Vec<Listener> = [
            80, 443, 22, 135, 1023, 1024, 1433, 2375, 2376, 3306, 5432, 5672, 6379, 9092, 9228, 9229, 9239, 9240,
            11211, 24678, 27017, 65535,
        ]
        .map(|port| at(port, 1))
        .to_vec();
        let left: Vec<u16> = attributed(&listeners, &[mine], &[], &FOLDERS).iter().map(|s| s.port).collect();
        assert_eq!(left, [80, 1024, 9228, 9240, 65535]);
        // The app's own: its ports and itself.
        let facts = |_: u32| None;
        let folders = [(id("app"), abs("src/app"))];
        let mine = [owned(&[1, 2], Some("app"))];
        let found = attribute(
            &[at(5173, 1), at(5174, 1), at(6000, 2)],
            &mine,
            &facts,
            &folders,
            &BTreeSet::from([5174]),
            &BTreeSet::from([2]),
        );
        assert_eq!(found, [server(5173, "app")]);
    }

    #[test]
    fn the_order_is_the_projects_and_eight_are_listed() {
        let owners = [owned(&[1], Some("web")), owned(&[2], Some("app"))];
        let mut listeners: Vec<Listener> = (0..6).map(|n| at(4100 - n, 1)).collect();
        listeners.extend((0..6).map(|n| at(5000 + n, 2)));
        let found = attributed(&listeners, &owners, &[], &FOLDERS);
        let ports: Vec<u16> = found.iter().map(|s| s.port).collect();
        assert_eq!(ports, [5000, 5001, 5002, 5003, 5004, 5005, 4095, 4096]);
        // Two that listen on one port are one server.
        let twice = attributed(&[at(5173, 1), at(5173, 1), at(5173, 2)], &owners, &[], &FOLDERS);
        assert_eq!(twice, [server(5173, "web")]);
    }

    #[test]
    fn command_lines_are_read_as_words() {
        assert_eq!(
            words(r#"node  "C:\a b\c.js" --x="d e" f\"g "" h"#),
            ["node", r"C:\a b\c.js", "--x=d e", "f\"g", "", "h"]
        );
        assert_eq!(words(r"C:\dir\ next"), [r"C:\dir\", "next"]);
        assert!(words("  ").is_empty());
        let node = abs("tools/node");
        let line = format!("\"{}\" rel.js --dir={} -p", node.display(), abs("x").display());
        assert_eq!(paths(&line).collect::<Vec<_>>(), [node, abs("x")]);
    }

    #[test]
    fn the_project_in_view_comes_first() {
        let store = StoreHandle::sqlite_in_memory().unwrap();
        let project = |name: &str, path: &str| monolith_core::Project {
            id: id(name),
            name: name.into(),
            path: abs(path),
            repo: None,
        };
        for (name, path) in [("app", "src/app"), ("web", "src/web"), ("zoo", "src/zoo")] {
            store.upsert_project(&project(name, path)).unwrap();
        }
        let StoreHandle::Sqlite(db) = &store else { panic!("a database") };
        let worktree = |name: &str, path: &str, removed: bool| monolith_core::Worktree {
            id: monolith_core::WorktreeId::new(name),
            project_id: id("web"),
            path: abs(path),
            branch: format!("monolith/{name}"),
            base: "main".into(),
            base_commit: None,
            main_checkout: abs("src/web"),
            subdir: String::new(),
            ports: None,
            created_at: monolith_core::Timestamp(0),
            removed_at: removed.then_some(monolith_core::Timestamp(1)),
        };
        db.upsert_worktree(&worktree("fix", "trees/web-fix", false)).unwrap();
        db.upsert_worktree(&worktree("old", "trees/web-old", true)).unwrap();
        let of = |in_view: Option<&str>| -> Vec<(String, PathBuf)> {
            let all = folders(&store, in_view.map(id).as_ref()).unwrap();
            all.into_iter().map(|(id, path)| (id.as_str().to_string(), path)).collect()
        };
        let row = |name: &str, path: &str| (name.to_string(), abs(path));
        assert_eq!(
            of(Some("web")),
            [row("web", "trees/web-fix"), row("web", "src/web"), row("app", "src/app"), row("zoo", "src/zoo")]
        );
        assert_eq!(of(None)[0], row("app", "src/app"));
        assert_eq!(of(Some("gone"))[0], row("app", "src/app"));
    }

    /// The real table and the real facts: a server of this process, whose program is not in a
    /// project, and one of a child of a job.
    #[cfg(windows)]
    #[test]
    fn a_processs_facts_are_read_once() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let processes = Processes::default();
        let me = std::process::id();
        let first = processes.facts(me).unwrap();
        assert_eq!(processes.facts(me), Some(first.clone()));
        // Another process has the number now.
        lock(&processes.0).get_mut(&me).unwrap().started += 1;
        assert_eq!(processes.facts(me), Some(first));
        let now = listeners().unwrap();
        let folder = std::env::current_exe().unwrap().parent().unwrap().to_path_buf();
        let facts = |pid| processes.facts(pid);
        let found = attribute(&now, &[], &facts, &[(id("me"), folder)], &BTreeSet::new(), &BTreeSet::new());
        assert!(found.len() == MAX_SERVERS || found.contains(&LocalServer { port, project: id("me") }), "{found:?}");
        processes.keep(&[]);
        assert!(lock(&processes.0).is_empty());
    }

    /// The whole way of a terminal's server: a program started in a shell listens; the system's
    /// table has it, the shell's job has its process, the shell's folder names the project. The
    /// program itself lies in another project's folder, which would name that one.
    #[cfg(windows)]
    #[test]
    fn a_server_of_a_shell_is_its_projects() {
        use tauri::ipc::{Channel, InvokeResponseBody};

        use crate::shells::{ShellHostConfig, ShellKind};

        let project = tempfile::tempdir().unwrap();
        let exe = std::env::current_exe().unwrap();
        let folders = [(id("app"), project.path().to_path_buf()), (id("tools"), exe.parent().unwrap().to_path_buf())];
        let base_env = || monolith_adapter_claude::env::user_default_environment().map_err(|e| e.to_string());
        // No Git profile's tools: the shell's folder is no repository of one.
        let host = ShellHost::new(ShellHostConfig {
            bundled_conpty: None,
            base_env: Box::new(base_env),
            tool_env: Box::new(|_| Vec::new()),
            cdp_blocked: false,
        });
        let bytes: Arc<Mutex<Vec<u8>>> = Arc::default();
        let output = {
            let bytes = Arc::clone(&bytes);
            Channel::new(move |body| {
                if let InvokeResponseBody::Raw(b) = body {
                    lock(&bytes).extend_from_slice(&b);
                }
                Ok(())
            })
        };
        let cwd = project.path().to_str().unwrap();
        let shell = host.open(Some(ShellKind::Cmd), Some(cwd), (200, 30), output, Channel::new(|_| Ok(()))).unwrap();
        let line = format!(
            "set {LISTEN_CHILD}=1 && \"{}\" --exact browser::servers::tests::listening_child --ignored --nocapture\r",
            exe.display()
        );
        shell.write(line.as_bytes(), crate::shells::InputCause::Paste).unwrap();
        let start = std::time::Instant::now();
        let port: u16 = loop {
            let text = String::from_utf8_lossy(&lock(&bytes)).into_owned();
            let digits = text.split("LISTENING AT ").nth(1).map(|rest| rest.chars().take_while(char::is_ascii_digit));
            if let Some(port) = digits.map(String::from_iter).and_then(|d| d.parse().ok()) {
                break port;
            }
            assert!(start.elapsed() < std::time::Duration::from_secs(30), "the program did not listen: {text}");
            std::thread::sleep(std::time::Duration::from_millis(50));
        };
        let now = listeners().unwrap();
        let pid = now.iter().find(|l| l.port == port).unwrap().pid;
        assert!(shell.process_ids().contains(&pid), "a process of the shell's job");
        let owned = of_shells(&host, &folders);
        assert!(owned.iter().any(|o| o.pids.contains(&pid) && o.project == Some(id("app"))));
        let processes = Processes::default();
        let facts = |pid| processes.facts(pid);
        let found = attribute(&now, &owned, &facts, &folders, &BTreeSet::new(), &BTreeSet::new());
        assert!(found.contains(&LocalServer { port, project: id("app") }), "{found:?}");
        // What no job of Monolith's started is the program's folder's.
        let guessed = attribute(&now, &[], &facts, &folders, &BTreeSet::new(), &BTreeSet::new());
        assert!(guessed.len() == MAX_SERVERS || guessed.contains(&LocalServer { port, project: id("tools") }));
        // The shell ends with what it started.
        host.close_all();
        let start = std::time::Instant::now();
        while listeners().unwrap().iter().any(|l| l.port == port && l.pid == pid) {
            assert!(start.elapsed() < std::time::Duration::from_secs(10), "the server stays");
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
    }

    #[cfg(windows)]
    const LISTEN_CHILD: &str = "MONOLITH_TEST_LISTEN_CHILD";

    /// The program of `a_server_of_a_shell_is_its_projects`: never run on its own.
    #[cfg(windows)]
    #[test]
    #[ignore = "started by a_server_of_a_shell_is_its_projects"]
    fn listening_child() {
        if std::env::var_os(LISTEN_CHILD).is_none() {
            return;
        }
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        println!("\nLISTENING AT {}\n", listener.local_addr().unwrap().port());
        // Until the shell's job ends it.
        let mut end = String::new();
        let _ = std::io::stdin().read_line(&mut end);
    }
}
