//! The shipped catalog (W4-12 acceptance): official hosts only, never an Anthropic or OpenAI
//! host, a licence on every entry with the off-list ones flagged, reviewed npm lockfiles, and
//! a server for every language on Windows x64.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::collections::BTreeSet;

use monolith_lsp_manager::catalog::{
    Catalog, Check, NPM_LOCKFILES, Platform, ServerKind, UpdateSource, banned_host, https_host, official_hosts,
};
use monolith_lsp_manager::licence;

fn every_url(s: &monolith_lsp_manager::catalog::Server) -> Vec<String> {
    let mut urls = vec![s.source.page.clone(), s.licence_url.clone(), s.homepage.clone()];
    for a in &s.assets {
        urls.push(a.url.clone());
        for c in &a.checks {
            urls.push(match c {
                Check::GithubDigest { api } => api.clone(),
                Check::Sha256File { url } | Check::Minisign { url, .. } | Check::NpmRegistry { url } => url.clone(),
            });
        }
    }
    if let Some(u) = &s.updates {
        urls.push(match u {
            UpdateSource::GithubLatest { url, .. }
            | UpdateSource::NpmLatest { url }
            | UpdateSource::NodeIndex { url } => url.clone(),
        });
    }
    if let Some(n) = &s.npm {
        urls.push(n.registry.clone());
    }
    urls
}

#[test]
fn the_shipped_catalog_uses_official_hosts_only() {
    let c = Catalog::embedded().unwrap();
    assert!(c.servers.len() >= 15);
    for s in &c.servers {
        let official = official_hosts(s.source.kind);
        for h in &s.source.hosts {
            assert!(official.contains(&h.as_str()), "{}: {h} is not an official host for {:?}", s.id, s.source.kind);
        }
        for url in every_url(s) {
            let host = https_host(&url).unwrap_or_else(|| panic!("{}: {url} is not https", s.id));
            assert!(!banned_host(&host), "{}: {url}", s.id);
        }
        // What a click fetches stays on the entry's hosts (validate() checks it as well).
        for a in &s.assets {
            assert!(s.source.hosts.contains(&https_host(&a.url).unwrap()), "{}: {}", s.id, a.url);
        }
    }
}

#[test]
fn a_catalog_naming_an_anthropic_or_openai_host_is_refused() {
    let base = Catalog::embedded().unwrap();
    assert!(base.validate().is_ok());
    let text = monolith_lsp_manager::catalog::EMBEDDED;
    for evil in ["api.anthropic.com", "claude.ai", "downloads.claude.com", "api.openai.com", "cdn.oaistatic.com"] {
        let poisoned = text.replacen(
            "https://registry.npmjs.org/basedpyright/-/basedpyright-1.40.2.tgz",
            &format!("https://{evil}/basedpyright-1.40.2.tgz"),
            1,
        );
        let err = Catalog::parse(&poisoned).unwrap_err().to_string();
        assert!(err.contains("banned host") || err.contains("not on the entry's hosts"), "{evil}: {err}");
        let hosts = text.replacen(
            r#"hosts = ["registry.npmjs.org"]"#,
            &format!(r#"hosts = ["registry.npmjs.org", "{evil}"]"#),
            1,
        );
        assert!(Catalog::parse(&hosts).unwrap_err().to_string().contains("banned host"), "{evil}");
    }
}

#[test]
fn every_entry_has_a_licence_and_off_list_ones_are_flagged() {
    let c = Catalog::embedded().unwrap();
    let mut flagged = BTreeSet::new();
    for s in &c.servers {
        assert!(licence::parse(&s.licence).is_ok(), "{}: {}", s.id, s.licence);
        assert!(s.licence_url.starts_with("https://"), "{}", s.id);
        if !s.licence_on_list() {
            flagged.insert(s.id.as_str());
        }
    }
    // texlab (GPL-3.0) and Eclipse JDT LS (EPL-2.0); bash-language-server through its
    // BlueOak-1.0.0 dependency (minimatch).
    assert_eq!(flagged, BTreeSet::from(["bash-language-server", "jdtls", "texlab"]));
    assert_eq!(c.get("texlab").unwrap().licence, "GPL-3.0-only");
    assert_eq!(c.get("jdtls").unwrap().licence, "EPL-2.0");
}

#[test]
fn shipped_lockfiles_are_reviewed_and_match_their_entries() {
    let c = Catalog::embedded().unwrap();
    for (id, package_json, lock) in NPM_LOCKFILES {
        let s = c.get(id).unwrap_or_else(|| panic!("{id} is not in the catalog"));
        let npm = s.npm.as_ref().unwrap();
        let manifest: serde_json::Value = serde_json::from_str(package_json).unwrap();
        assert_eq!(manifest["dependencies"][&npm.package], s.version, "{id}: package.json pins the catalog version");
        let lock: serde_json::Value = serde_json::from_str(lock).unwrap();
        assert_eq!(lock["lockfileVersion"], 3, "{id}");
        let packages = lock["packages"].as_object().unwrap();
        assert_eq!(packages[&format!("node_modules/{}", npm.package)]["version"], s.version, "{id}");
        let mut off_list = BTreeSet::new();
        for (path, p) in packages.iter().filter(|(k, _)| !k.is_empty()) {
            let resolved = p["resolved"].as_str().unwrap_or_else(|| panic!("{id}: {path} has no resolved URL"));
            assert!(resolved.starts_with(&npm.registry), "{id}: {path} comes from {resolved}");
            assert!(
                p["integrity"].as_str().is_some_and(|i| i.starts_with("sha512-")),
                "{id}: {path} has no sha512 integrity"
            );
            let l = p["license"].as_str().unwrap_or_else(|| panic!("{id}: {path} has no licence"));
            if !licence::allowed(l).unwrap_or(false) {
                off_list.insert(l.to_string());
            }
        }
        let declared: BTreeSet<String> = s.dependency_licences.iter().cloned().collect();
        assert_eq!(off_list, declared, "{id}: dependency_licences must list the lockfile's off-list licences");
    }
    // Every npm-install entry has its lockfile.
    for s in c.servers.iter().filter(|s| s.npm.is_some()) {
        assert!(NPM_LOCKFILES.iter().any(|(id, _, _)| *id == s.id), "{}", s.id);
    }
}

#[test]
fn every_language_has_a_server_on_windows_x64_and_npm_servers_have_node() {
    let c = Catalog::embedded().unwrap();
    for language in c.languages() {
        assert!(c.for_language(&language).any(|s| s.available_on(Platform::WindowsX64)), "{language}");
    }
    let node = c.get("node").unwrap();
    assert_eq!(node.kind, ServerKind::Runtime);
    for s in &c.servers {
        if let Some(r) = &s.runtime
            && r.id == "node"
        {
            assert!(monolith_lsp_manager::version_at_least(&node.version, &r.min), "{} needs node {}", s.id, r.min);
        }
        if s.kind == ServerKind::Server {
            for a in &s.assets {
                assert!(a.sha256.is_some() || a.integrity.is_some(), "{}: {}", s.id, a.name);
            }
        }
    }
    // The design's first entries are all here.
    for id in [
        "rust-analyzer",
        "clangd",
        "basedpyright",
        "pyright",
        "ruff",
        "typescript-language-server",
        "lua-language-server",
        "marksman",
        "zls",
        "tinymist",
        "texlab",
        "jdtls",
        "node",
    ] {
        assert!(c.get(id).is_some(), "{id}");
    }
}
