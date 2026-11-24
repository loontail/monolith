//! Local pages' files: the workspace guard (ADR 0012) behind `monolith_browser::LocalFiles`.
//!
//! A page is served from the folder its HTML file lies in and the folders below it, read-only,
//! through the same root, deny rules, link walk and handle-based read as every other file view.
//! The engine's handler adds the headers and the offline rules.

use std::collections::HashMap;
use std::io::Read;
use std::sync::{Arc, Mutex};

use monolith_browser::local::MAX_FILE;
use monolith_browser::{LocalFile, LocalFiles, LocalSite};
use monolith_core::RootId;
use monolith_core::workspace::FsErrorCode;
use monolith_workspace::{Workspace, kinds};
use tauri::Url;

/// One folder of a workspace root.
struct Folder {
    ws: Arc<Workspace>,
    root: RootId,
    /// The folder in the root, `""` for the root itself.
    base: String,
    /// A picked file: the only path there is.
    only: Option<String>,
}

impl LocalFiles for Folder {
    fn read(&self, path: &str) -> Option<LocalFile> {
        let rel = match &self.only {
            Some(name) if name == path => String::new(),
            Some(_) => return None,
            None => join(&self.base, path),
        };
        let served = self.ws.open_root(&self.root, &rel).ok()?;
        if served.size > MAX_FILE {
            return None;
        }
        let mime = page_mime(&served.name, served.mime);
        let mut bytes = Vec::with_capacity(usize::try_from(served.size).ok()?);
        // A file that grows while it is read stays within the cap.
        served.file.take(MAX_FILE + 1).read_to_end(&mut bytes).ok()?;
        (bytes.len() as u64 <= MAX_FILE).then_some(LocalFile { bytes, mime: mime.to_string() })
    }
}

fn join(base: &str, path: &str) -> String {
    if base.is_empty() { path.to_string() } else { format!("{base}/{path}") }
}

/// The media type in a local page. The file views serve scripts and styles as plain text
/// (they must never run there); here they are the point.
fn page_mime(name: &str, served: &'static str) -> &'static str {
    match kinds::extension(name).as_deref() {
        Some("js" | "mjs" | "cjs") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("wasm") => "application/wasm",
        Some("webmanifest") => "application/manifest+json",
        Some("map") => "application/json",
        _ => served,
    }
}

/// The HTML files a local page may be.
fn is_page(name: &str) -> bool {
    matches!(kinds::extension(name).as_deref(), Some("html" | "htm" | "xhtml"))
}

/// The sites of this run: one random host per opened folder.
#[derive(Default)]
pub struct LocalSites(Mutex<HashMap<(RootId, String), LocalSite>>);

impl LocalSites {
    /// The site that serves `rel`'s folder, and `rel`'s address in it. The file is read once
    /// here, so what the guard refuses is an error and not an empty tab.
    pub fn open(&self, ws: &Arc<Workspace>, root: &RootId, rel: &str) -> Result<(LocalSite, Url), FsErrorCode> {
        let info = ws.root(root).ok_or(FsErrorCode::Invalid)?;
        let (base, name, only) = if info.is_file {
            if !rel.is_empty() {
                return Err(FsErrorCode::Invalid);
            }
            (String::new(), info.name.clone(), Some(info.name))
        } else {
            let (base, name) = rel.rsplit_once('/').unwrap_or(("", rel));
            (base.to_string(), name.to_string(), None)
        };
        if !is_page(&name) {
            return Err(FsErrorCode::Invalid);
        }
        ws.open_root(root, rel)?;
        let mut sites = self.0.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let key = (root.clone(), base.clone());
        let site = match sites.get(&key) {
            Some(site) => site.clone(),
            None => {
                let files = Folder { ws: Arc::clone(ws), root: root.clone(), base, only };
                let site = LocalSite::new(Arc::new(files)).ok_or(FsErrorCode::Unavailable)?;
                sites.insert(key, site.clone());
                site
            }
        };
        let url = site.url(&name).ok_or(FsErrorCode::Invalid)?;
        Ok((site, url))
    }

    #[cfg(test)]
    pub fn insert(&self, site: LocalSite) {
        self.0.lock().unwrap().insert((RootId::new(site.host()), String::new()), site);
    }

    /// The (offline) site of a local page's host.
    pub fn by_host(&self, host: &str) -> Option<LocalSite> {
        let sites = self.0.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        sites.values().find(|s| s.host() == host).cloned()
    }
}

#[cfg(test)]
#[cfg(windows)]
mod tests {
    use std::path::Path;

    use monolith_core::workspace::RootKind;
    use monolith_workspace::{DenyRulesSpec, RootSpec};

    use super::*;

    fn workspace(tmp: &Path) -> Arc<Workspace> {
        let data = tmp.join("data");
        std::fs::create_dir_all(&data).unwrap();
        Arc::new(Workspace::new(&DenyRulesSpec {
            data_root: data,
            data_root_allowed: vec![],
            denied_trees: vec![],
            config_dirs: vec![],
            user_home: None,
            names_anywhere: vec![".credentials.json".into()],
            config_entry_protected: Arc::new(|_| false),
            view_only_trees: vec![],
        }))
    }

    fn write(dir: &Path, rel: &str, text: &str) {
        let path = dir.join(rel);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    fn project(ws: &Workspace, dir: &Path) -> RootId {
        ws.add_root(RootSpec {
            kind: RootKind::Project,
            path: dir.to_path_buf(),
            scope: "project:p".into(),
            read_only: false,
        })
        .unwrap()
        .id
    }

    fn get(site: &LocalSite, url: &Url, path: &str) -> (u16, String) {
        let a = site.answer("GET", &url.join(path).unwrap());
        (a.status, String::from_utf8_lossy(&a.body).into_owned())
    }

    #[test]
    fn a_page_sees_its_own_folder_through_the_guard() {
        let tmp = tempfile::tempdir().unwrap();
        let ws = workspace(tmp.path());
        let dir = tmp.path().join("project");
        write(&dir, "report/index.html", "<h1>r</h1>");
        write(&dir, "report/app.js", "1");
        write(&dir, "report/style.css", "a{}");
        write(&dir, "report/img/a.png", "png");
        write(&dir, "report/.credentials.json", "SECRET");
        write(&dir, "secret.txt", "SECRET");
        write(&dir, "other/index.html", "other");
        let root = project(&ws, &dir);
        let sites = LocalSites::default();
        let (site, url) = sites.open(&ws, &root, "report/index.html").unwrap();
        assert_eq!(url.path(), "/index.html");
        assert_eq!(get(&site, &url, "/"), (200, "<h1>r</h1>".into()));
        for (path, mime) in [
            ("/app.js", "text/javascript"),
            ("/style.css", "text/css"),
            ("/img/a.png", "image/png"),
            ("/index.html", "text/html"),
        ] {
            let a = site.answer("GET", &url.join(path).unwrap());
            assert_eq!(a.status, 200, "{path}");
            assert!(a.header_block().contains(&format!("Content-Type: {mime}")), "{path}");
        }
        // Above the folder, denied names, other forms of a name.
        for path in [
            "/.credentials.json",
            "/secret.txt",
            "/..%2fsecret.txt",
            "/%2e%2e/secret.txt",
            "/..%5csecret.txt",
            "/index.html::$DATA",
            "/index.html.",
            "/INDEX~1.HTM",
            "/nul",
            "/report/index.html",
        ] {
            let (status, body) = get(&site, &url, path);
            assert!(status == 404 && body.is_empty(), "{path}: {status} {body}");
        }
        // The same folder again has the same host; another folder has another.
        let (again, _) = sites.open(&ws, &root, "report/index.html").unwrap();
        let (other, _) = sites.open(&ws, &root, "other/index.html").unwrap();
        assert_eq!(again.host(), site.host());
        assert_ne!(other.host(), site.host());
    }

    #[test]
    fn links_out_of_the_project_are_refused() {
        let tmp = tempfile::tempdir().unwrap();
        let ws = workspace(tmp.path());
        let dir = tmp.path().join("project");
        write(&dir, "index.html", "x");
        write(tmp.path(), "outside/secret.txt", "SECRET");
        write(tmp.path(), "data/secret.txt", "SECRET");
        let status = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(dir.join("link"))
            .arg(tmp.path().join("outside"))
            .stdout(std::process::Stdio::null())
            .status()
            .unwrap();
        assert!(status.success());
        // A hard link to a file of Monolith's own data.
        std::fs::hard_link(tmp.path().join("data/secret.txt"), dir.join("hard.txt")).unwrap();
        let root = project(&ws, &dir);
        let (site, url) = LocalSites::default().open(&ws, &root, "index.html").unwrap();
        for path in ["/link/secret.txt", "/hard.txt"] {
            assert_eq!(get(&site, &url, path), (404, String::new()), "{path}");
        }
    }

    #[test]
    fn only_html_the_guard_allows_opens() {
        let tmp = tempfile::tempdir().unwrap();
        let ws = workspace(tmp.path());
        let dir = tmp.path().join("project");
        write(&dir, "index.html", "x");
        write(&dir, "run.exe", "x");
        write(&dir, "a.js", "x");
        let root = project(&ws, &dir);
        let sites = LocalSites::default();
        for bad in ["run.exe", "a.js", "", "missing.html", "../project/index.html", "index.html/", r"x\index.html"] {
            assert!(sites.open(&ws, &root, bad).is_err(), "{bad:?}");
        }
        assert!(sites.open(&ws, &RootId::new("r-unknown"), "index.html").is_err());
        // One picked file: it, and nothing beside it.
        let pick = ws
            .add_root(RootSpec {
                kind: RootKind::Pick,
                path: dir.join("index.html"),
                scope: "project:p".into(),
                read_only: true,
            })
            .unwrap()
            .id;
        let (site, url) = sites.open(&ws, &pick, "").unwrap();
        assert_eq!(get(&site, &url, "/index.html"), (200, "x".into()));
        assert_eq!(get(&site, &url, "/a.js").0, 404);
        assert!(sites.open(&ws, &pick, "index.html").is_err());
    }
}
