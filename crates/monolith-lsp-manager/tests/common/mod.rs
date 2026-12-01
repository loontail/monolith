//! Test fixtures for the manager: an HTTPS server on 127.0.0.1 with a test CA made at runtime
//! (the manager's fetcher trusts exactly that CA), a plain HTTP server that must never be
//! reached, archive builders (good, tampered, zip-slip, links), a minisign signer and a
//! catalog that points every URL at the fixture. Nothing here touches the internet.

#![allow(dead_code, clippy::unwrap_used, clippy::expect_used)]

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use monolith_lsp_manager::catalog::Catalog;
use monolith_lsp_manager::{Fetcher, Manager};

/// What a path answers.
#[derive(Clone, Debug)]
pub enum Route {
    Ok(Vec<u8>),
    Status(u16),
    Redirect(String),
    /// Declares `declared` bytes, sends `body`, closes.
    Truncated {
        body: Vec<u8>,
        declared: usize,
    },
    /// No Content-Length: the body ends when the connection closes.
    CloseDelimited(Vec<u8>),
}

#[derive(Default)]
struct Shared {
    routes: Mutex<HashMap<String, Route>>,
    requests: AtomicU64,
    paths: Mutex<Vec<String>>,
}

/// An HTTP(S) server on 127.0.0.1 that counts requests.
pub struct Fixture {
    pub port: u16,
    pub ca_der: Vec<u8>,
    shared: Arc<Shared>,
}

fn read_request(stream: &mut dyn Read) -> Option<String> {
    let mut reader = BufReader::new(stream);
    let mut first = String::new();
    reader.read_line(&mut first).ok()?;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).ok()? == 0 || line.trim_end().is_empty() {
            break;
        }
    }
    let path = first.split_whitespace().nth(1)?.to_string();
    Some(path)
}

fn respond(stream: &mut dyn Write, route: Option<Route>) {
    let head = |status: &str, extra: &str, len: Option<usize>| {
        let length = len.map(|n| format!("Content-Length: {n}\r\n")).unwrap_or_default();
        format!("HTTP/1.1 {status}\r\n{extra}{length}Connection: close\r\n\r\n")
    };
    match route {
        None => {
            let _ = stream.write_all(head("404 Not Found", "", Some(0)).as_bytes());
        }
        Some(Route::Ok(body)) => {
            let _ = stream
                .write_all(head("200 OK", "Content-Type: application/octet-stream\r\n", Some(body.len())).as_bytes());
            let _ = stream.write_all(&body);
        }
        Some(Route::Status(code)) => {
            let _ = stream.write_all(head(&format!("{code} Status"), "", Some(0)).as_bytes());
        }
        Some(Route::Redirect(location)) => {
            let _ = stream.write_all(head("302 Found", &format!("Location: {location}\r\n"), Some(0)).as_bytes());
        }
        Some(Route::Truncated { body, declared }) => {
            let _ = stream.write_all(head("200 OK", "", Some(declared)).as_bytes());
            let _ = stream.write_all(&body);
        }
        Some(Route::CloseDelimited(body)) => {
            let _ = stream.write_all(head("200 OK", "", None).as_bytes());
            let _ = stream.write_all(&body);
        }
    }
    let _ = stream.flush();
}

fn tls_config(ca: &rcgen::Issuer<'static, rcgen::KeyPair>) -> Arc<rustls::ServerConfig> {
    let leaf_key = rcgen::KeyPair::generate().unwrap();
    let mut params = rcgen::CertificateParams::new(vec!["127.0.0.1".to_string(), "localhost".to_string()]).unwrap();
    params.extended_key_usages = vec![rcgen::ExtendedKeyUsagePurpose::ServerAuth];
    params.distinguished_name.push(rcgen::DnType::CommonName, "127.0.0.1");
    let leaf = params.signed_by(&leaf_key, ca).unwrap();
    let key = rustls::pki_types::PrivateKeyDer::Pkcs8(leaf_key.serialize_der().into());
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let config = rustls::ServerConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_no_client_auth()
        .with_single_cert(vec![leaf.der().clone()], key)
        .unwrap();
    Arc::new(config)
}

impl Fixture {
    /// An HTTPS fixture with its own test CA.
    pub fn https() -> Fixture {
        let ca_key = rcgen::KeyPair::generate().unwrap();
        let mut ca_params = rcgen::CertificateParams::new(Vec::<String>::new()).unwrap();
        ca_params.is_ca = rcgen::IsCa::Ca(rcgen::BasicConstraints::Unconstrained);
        ca_params.distinguished_name.push(rcgen::DnType::CommonName, "Monolith test CA");
        ca_params.key_usages = vec![
            rcgen::KeyUsagePurpose::KeyCertSign,
            rcgen::KeyUsagePurpose::CrlSign,
            rcgen::KeyUsagePurpose::DigitalSignature,
        ];
        let ca_cert = ca_params.self_signed(&ca_key).unwrap();
        let ca_der = ca_cert.der().to_vec();
        let issuer = rcgen::Issuer::new(ca_params, ca_key);
        let config = tls_config(&issuer);
        Fixture::start(Some(config), ca_der)
    }

    /// A plain-HTTP fixture (redirect targets that must never be requested).
    pub fn plain() -> Fixture {
        Fixture::start(None, Vec::new())
    }

    fn start(tls: Option<Arc<rustls::ServerConfig>>, ca_der: Vec<u8>) -> Fixture {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let shared = Arc::new(Shared::default());
        let s = Arc::clone(&shared);
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(stream) = stream else { continue };
                let s = Arc::clone(&s);
                let tls = tls.clone();
                std::thread::spawn(move || handle(stream, tls, &s));
            }
        });
        Fixture { port, ca_der, shared }
    }

    pub fn base(&self) -> String {
        format!("https://127.0.0.1:{}", self.port)
    }

    pub fn host(&self) -> String {
        format!("127.0.0.1:{}", self.port)
    }

    pub fn route(&self, path: &str, route: Route) {
        self.shared.routes.lock().unwrap().insert(path.to_string(), route);
    }

    pub fn requests(&self) -> u64 {
        self.shared.requests.load(Ordering::SeqCst)
    }

    pub fn paths(&self) -> Vec<String> {
        self.shared.paths.lock().unwrap().clone()
    }

    pub fn fetcher(&self) -> Fetcher {
        Fetcher::with_test_root("0.0.0-test", &self.ca_der)
    }
}

fn handle(stream: TcpStream, tls: Option<Arc<rustls::ServerConfig>>, shared: &Shared) {
    let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(10)));
    match tls {
        Some(config) => {
            let Ok(conn) = rustls::ServerConnection::new(config) else { return };
            let mut tls = rustls::StreamOwned::new(conn, stream);
            serve_one(&mut tls, shared);
            tls.conn.send_close_notify();
            let _ = tls.flush();
        }
        None => {
            let mut stream = stream;
            serve_one(&mut stream, shared);
        }
    }
}

fn serve_one<S: Read + Write>(stream: &mut S, shared: &Shared) {
    let Some(path) = read_request(stream) else { return };
    shared.requests.fetch_add(1, Ordering::SeqCst);
    shared.paths.lock().unwrap().push(path.clone());
    let route = shared.routes.lock().unwrap().get(&path).cloned();
    respond(stream, route);
}

// ---- digests ----

pub fn sha256_hex(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    monolith_lsp_manager::verify::hex(&Sha256::digest(bytes))
}

pub fn integrity(bytes: &[u8]) -> String {
    use base64::Engine;
    use sha2::{Digest, Sha512};
    format!("sha512-{}", base64::engine::general_purpose::STANDARD.encode(Sha512::digest(bytes)))
}

// ---- archives ----

/// A zip with `(name, bytes)` entries, deflated.
pub fn zip(entries: &[(&str, &[u8])]) -> Vec<u8> {
    let mut buf = std::io::Cursor::new(Vec::new());
    {
        let mut w = zip::ZipWriter::new(&mut buf);
        let options = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        for (name, bytes) in entries {
            w.start_file(*name, options).unwrap();
            w.write_all(bytes).unwrap();
        }
        w.finish().unwrap();
    }
    buf.into_inner()
}

/// A zip with one symlink entry.
pub fn zip_with_symlink(link: &str, target: &str) -> Vec<u8> {
    let mut buf = std::io::Cursor::new(Vec::new());
    {
        let mut w = zip::ZipWriter::new(&mut buf);
        let options = zip::write::SimpleFileOptions::default();
        w.start_file("ok.txt", options).unwrap();
        w.write_all(b"ok").unwrap();
        w.add_symlink(link, target, options).unwrap();
        w.finish().unwrap();
    }
    buf.into_inner()
}

/// A gzip-compressed tar with `(name, bytes)` regular files; names are written raw (so a test
/// can put `..` in one).
pub fn tgz(entries: &[(&str, &[u8])]) -> Vec<u8> {
    tgz_with(entries, None)
}

/// [`tgz`] plus one symlink entry `(name, target)`.
pub fn tgz_with(entries: &[(&str, &[u8])], symlink: Option<(&str, &str)>) -> Vec<u8> {
    let gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
    let mut b = tar::Builder::new(gz);
    for (name, bytes) in entries {
        let mut h = tar::Header::new_gnu();
        let raw = name.as_bytes();
        h.as_gnu_mut().unwrap().name[..raw.len()].copy_from_slice(raw);
        h.set_size(bytes.len() as u64);
        h.set_mode(0o644);
        h.set_entry_type(tar::EntryType::Regular);
        h.set_cksum();
        b.append(&h, *bytes).unwrap();
    }
    if let Some((name, target)) = symlink {
        let mut h = tar::Header::new_gnu();
        h.as_gnu_mut().unwrap().name[..name.len()].copy_from_slice(name.as_bytes());
        h.set_size(0);
        h.set_entry_type(tar::EntryType::Symlink);
        h.set_link_name(target).unwrap();
        h.set_cksum();
        b.append(&h, std::io::empty()).unwrap();
    }
    b.into_inner().unwrap().finish().unwrap()
}

// ---- minisign ----

/// A minisign key pair for fixture releases.
pub struct Minisign {
    key: ring::signature::Ed25519KeyPair,
    key_id: [u8; 8],
}

impl Minisign {
    pub fn new() -> Minisign {
        let rng = ring::rand::SystemRandom::new();
        let pkcs8 = ring::signature::Ed25519KeyPair::generate_pkcs8(&rng).unwrap();
        let key = ring::signature::Ed25519KeyPair::from_pkcs8(pkcs8.as_ref()).unwrap();
        let mut key_id = [0u8; 8];
        ring::rand::SecureRandom::fill(&rng, &mut key_id).unwrap();
        Minisign { key, key_id }
    }

    /// The public key line (`RW...`).
    pub fn public_key(&self) -> String {
        use base64::Engine;
        use ring::signature::KeyPair;
        let mut bin = b"Ed".to_vec();
        bin.extend_from_slice(&self.key_id);
        bin.extend_from_slice(self.key.public_key().as_ref());
        base64::engine::general_purpose::STANDARD.encode(bin)
    }

    /// A prehashed (`ED`) signature file over `data`.
    pub fn sign(&self, data: &[u8]) -> Vec<u8> {
        use base64::Engine;
        use blake2::{Blake2b512, Digest};
        let hash = Blake2b512::digest(data);
        let sig = self.key.sign(&hash);
        let mut bin = b"ED".to_vec();
        bin.extend_from_slice(&self.key_id);
        bin.extend_from_slice(sig.as_ref());
        let trusted = "timestamp:1795000000\tfile:fixture.zip\thashed";
        let mut global = sig.as_ref().to_vec();
        global.extend_from_slice(trusted.as_bytes());
        let global_sig = self.key.sign(&global);
        let b64 = base64::engine::general_purpose::STANDARD;
        format!(
            "untrusted comment: fixture signature\n{}\ntrusted comment: {trusted}\n{}\n",
            b64.encode(bin),
            b64.encode(global_sig.as_ref())
        )
        .into_bytes()
    }
}

// ---- catalog ----

/// One fixture entry: a native server with one zip (or raw) asset for this platform.
pub struct Entry {
    pub id: String,
    pub licence: String,
    pub version: String,
    pub asset_name: String,
    pub format: String,
    pub bytes: Vec<u8>,
    /// TOML for the checks array (`[...]`), with `{base}` for the fixture's URL.
    pub checks: String,
    pub program: String,
    pub detect: Vec<String>,
}

impl Entry {
    pub fn zip(id: &str, files: &[(&str, &[u8])], program: &str) -> Entry {
        Entry {
            id: id.into(),
            licence: "MIT".into(),
            version: "1.0.0".into(),
            asset_name: format!("{id}-1.0.0.zip"),
            format: "zip".into(),
            bytes: zip(files),
            checks: "[]".into(),
            program: program.into(),
            detect: Vec::new(),
        }
    }

    pub fn path(&self) -> String {
        format!("/dl/{}/{}", self.version, self.asset_name)
    }
}

/// A catalog TOML whose entries all point at `fixture`.
pub fn catalog_toml(fixture: &Fixture, entries: &[&Entry]) -> String {
    let base = fixture.base();
    let host = fixture.host();
    let mut out = String::from("schema = 1\nreviewed = \"2026-11-24\"\n");
    for e in entries {
        let platform = monolith_lsp_manager::catalog::Platform::current().as_str();
        let detect = e.detect.iter().map(|d| format!("{d:?}")).collect::<Vec<_>>().join(", ");
        out.push_str(&format!(
            r#"
[[server]]
id = "{id}"
name = "{id}"
kind = "server"
languages = ["{id}-lang"]
version = "{version}"
licence = "{licence}"
licence_url = "{base}/licence"
homepage = "{base}/home"
launch = {{ kind = "native", program = "{program}", args = ["--stdio"] }}
detect = {{ path = [{detect}] }}

[server.source]
kind = "github"
label = "fixture"
page = "{base}/page"
hosts = ["{host}"]

[[server.asset]]
platform = "{platform}"
name = "{name}"
url = "{base}{path}"
size = {size}
sha256 = "{sha}"
format = "{format}"
checks = {checks}
"#,
            id = e.id,
            version = e.version,
            licence = e.licence,
            program = e.program,
            name = e.asset_name,
            path = e.path(),
            size = e.bytes.len(),
            sha = sha256_hex(&e.bytes),
            format = e.format,
            checks = e.checks.replace("{base}", &base),
        ));
    }
    out
}

/// Serves each entry's asset at its path.
pub fn serve(fixture: &Fixture, entries: &[&Entry]) {
    for e in entries {
        fixture.route(&e.path(), Route::Ok(e.bytes.clone()));
    }
}

/// A manager over `toml` with its store in `dir`.
pub fn manager(fixture: &Fixture, dir: &Path, toml: &str) -> Manager {
    let catalog = Catalog::parse(toml).unwrap();
    let within = std::sync::Arc::new(Within(dir.to_path_buf()));
    Manager::new(dir.join("lsp"), catalog, fixture.fetcher()).with_files(within)
}

/// The file system below the test's own folder, and nothing of the machine's (a Node.js or a Go
/// where installers put them).
pub struct Within(pub PathBuf);

impl monolith_lsp_manager::detect::Files for Within {
    fn is_file(&self, path: &Path) -> bool {
        path.starts_with(&self.0) && monolith_lsp_manager::detect::RealFiles.is_file(path)
    }
    fn dirs(&self, dir: &Path) -> Vec<PathBuf> {
        if dir.starts_with(&self.0) { monolith_lsp_manager::detect::RealFiles.dirs(dir) } else { Vec::new() }
    }
    fn text(&self, path: &Path) -> Option<String> {
        path.starts_with(&self.0).then(|| monolith_lsp_manager::detect::RealFiles.text(path)).flatten()
    }
    fn version(&self, program: &Path) -> Option<String> {
        program.starts_with(&self.0).then(|| monolith_lsp_manager::detect::RealFiles.version(program)).flatten()
    }
    fn is_program(&self, path: &Path) -> bool {
        path.starts_with(&self.0) && monolith_lsp_manager::detect::RealFiles.is_program(path)
    }
    fn real(&self, path: &Path) -> Option<PathBuf> {
        monolith_lsp_manager::detect::RealFiles.real(path).filter(|real| real.starts_with(&self.0))
    }
}

/// A program a test puts on this PC: `bytes` at `path`, executable on Unix.
pub fn program(path: &Path, bytes: &[u8]) {
    std::fs::write(path, bytes).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
}

/// `PATH` of these folders.
pub fn path_of(dirs: &[&Path]) -> String {
    std::env::join_paths(dirs).unwrap().to_string_lossy().into_owned()
}

/// Every file under `dir` (relative), for "nothing installed" checks.
pub fn tree(dir: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&d) else { continue };
        for e in entries.flatten() {
            let p = e.path();
            if p.is_dir() {
                stack.push(p.clone());
            }
            out.push(p.strip_prefix(dir).unwrap().to_path_buf());
        }
    }
    out.sort();
    out
}

/// The installed server folders of a store (`<id>\<version>`).
pub fn installed(dir: &Path) -> Vec<String> {
    tree(&dir.join("lsp"))
        .into_iter()
        .filter(|p| {
            p.components().count() == 2
                && !p.starts_with(".partial")
                && !p.starts_with(".trash")
                && !p.starts_with(".data")
        })
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .collect()
}

pub fn progress() -> impl Fn(monolith_lsp_manager::install::Progress) + Sync {
    |_| {}
}

/// The lsp-test-server binary.
pub fn test_server() -> PathBuf {
    PathBuf::from(env!("CARGO_BIN_EXE_lsp-test-server"))
}

/// The view of one language.
pub fn language(m: &Manager, id: &str, env: &[(String, String)]) -> monolith_lsp_manager::LanguageView {
    m.overview(env).languages.into_iter().find(|l| l.id == id).expect("the language is listed")
}

/// The process environment with `dir` as its only `PATH` entry.
pub fn path_env(dir: &Path) -> Vec<(String, String)> {
    let mut env: Vec<(String, String)> = process_env()
        .into_iter()
        .filter(|(k, _)| {
            !["PATH", "ProgramFiles", "APPDATA", "USERPROFILE", "JAVA_HOME", "GOBIN", "GOPATH"]
                .iter()
                .any(|n| k.eq_ignore_ascii_case(n))
        })
        .collect();
    env.push(("PATH".into(), dir.to_string_lossy().into_owned()));
    env
}

/// The process environment as pairs (tests use it as the "default block").
pub fn process_env() -> Vec<(String, String)> {
    std::env::vars_os().map(|(k, v)| (k.to_string_lossy().into_owned(), v.to_string_lossy().into_owned())).collect()
}
