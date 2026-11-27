//! An HTTPS server on 127.0.0.1 with a test CA made at runtime, for the Git hosts' interfaces:
//! routes a test sets, or the stand-in hosts that know every token the stand-ins handed out
//! ([`crate::store::mint`]). Nothing here reaches the internet; it is never shipped.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use base64::Engine as _;

use crate::pulls;
use crate::store::login_of;

/// What a path answers.
#[derive(Clone, Debug)]
pub enum Route {
    /// A status, a body and headers (`name: value`).
    Answer {
        status: u16,
        body: String,
        headers: Vec<String>,
    },
    Redirect(String),
    /// A body of this many bytes.
    Big(usize),
    /// Waits this long before it answers 200.
    Slow(Duration),
}

impl Route {
    pub fn json(body: &str) -> Route {
        Route::Answer { status: 200, body: body.to_string(), headers: vec!["Content-Type: application/json".into()] }
    }

    pub fn status(status: u16) -> Route {
        Route::Answer { status, body: String::new(), headers: Vec::new() }
    }
}

/// One request the server got.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Seen {
    /// `GET`, `POST`.
    pub method: String,
    pub path: String,
    /// The `Authorization` header, as sent.
    pub authorization: Option<String>,
    pub user_agent: Option<String>,
    /// What a `POST` sent (its first megabyte).
    pub body: String,
}

#[derive(Default)]
struct Shared {
    /// By path and, when set, the `Authorization` value it answers.
    routes: Mutex<HashMap<(String, Option<String>), Route>>,
    seen: Mutex<Vec<Seen>>,
    requests: AtomicU64,
    /// Paths no route names are answered as the stand-in hosts would.
    fakes: AtomicBool,
}

/// The server. It runs as long as the process.
pub struct HostFixture {
    pub port: u16,
    pub ca_der: Vec<u8>,
    shared: Arc<Shared>,
}

fn tls_config(ca: &rcgen::Issuer<'static, rcgen::KeyPair>) -> Arc<rustls::ServerConfig> {
    let leaf_key = rcgen::KeyPair::generate().expect("a key");
    let mut params =
        rcgen::CertificateParams::new(vec!["127.0.0.1".to_string(), "localhost".to_string()]).expect("names");
    params.extended_key_usages = vec![rcgen::ExtendedKeyUsagePurpose::ServerAuth];
    params.distinguished_name.push(rcgen::DnType::CommonName, "127.0.0.1");
    let leaf = params.signed_by(&leaf_key, ca).expect("a certificate");
    let key = rustls::pki_types::PrivateKeyDer::Pkcs8(leaf_key.serialize_der().into());
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let config = rustls::ServerConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .expect("protocols")
        .with_no_client_auth()
        .with_single_cert(vec![leaf.der().clone()], key)
        .expect("a server");
    Arc::new(config)
}

impl HostFixture {
    /// A server with its own test CA.
    pub fn start() -> HostFixture {
        let ca_key = rcgen::KeyPair::generate().expect("a key");
        let mut ca = rcgen::CertificateParams::new(Vec::<String>::new()).expect("a CA");
        ca.is_ca = rcgen::IsCa::Ca(rcgen::BasicConstraints::Unconstrained);
        ca.distinguished_name.push(rcgen::DnType::CommonName, "Monolith test CA");
        ca.key_usages = vec![
            rcgen::KeyUsagePurpose::KeyCertSign,
            rcgen::KeyUsagePurpose::CrlSign,
            rcgen::KeyUsagePurpose::DigitalSignature,
        ];
        let cert = ca.self_signed(&ca_key).expect("a CA certificate");
        let ca_der = cert.der().to_vec();
        let config = tls_config(&rcgen::Issuer::new(ca, ca_key));
        let listener = TcpListener::bind("127.0.0.1:0").expect("a port");
        let port = listener.local_addr().expect("an address").port();
        let shared = Arc::new(Shared::default());
        let s = Arc::clone(&shared);
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(stream) = stream else { continue };
                let (s, config) = (Arc::clone(&s), Arc::clone(&config));
                std::thread::spawn(move || handle(stream, config, &s));
            }
        });
        HostFixture { port, ca_der, shared }
    }

    /// A server that answers as the stand-in hosts do.
    pub fn with_fakes() -> HostFixture {
        let fixture = HostFixture::start();
        fixture.shared.fakes.store(true, Ordering::SeqCst);
        fixture
    }

    /// `https://127.0.0.1:<port>`.
    pub fn origin(&self) -> String {
        format!("https://127.0.0.1:{}", self.port)
    }

    /// The test CA as a PEM file's text, for git's `http.sslCAInfo`.
    pub fn ca_pem(&self) -> String {
        let text = base64::engine::general_purpose::STANDARD.encode(&self.ca_der);
        let lines: Vec<&str> =
            text.as_bytes().chunks(64).map(|c| std::str::from_utf8(c).expect("base64 is text")).collect();
        format!("-----BEGIN CERTIFICATE-----\n{}\n-----END CERTIFICATE-----\n", lines.join("\n"))
    }

    /// What `path` answers whatever signs in.
    pub fn route(&self, path: &str, route: Route) {
        lock(&self.shared.routes).insert((path.to_string(), None), route);
    }

    /// What `path` answers to exactly this `Authorization` value.
    pub fn route_for(&self, path: &str, authorization: &str, route: Route) {
        lock(&self.shared.routes).insert((path.to_string(), Some(authorization.to_string())), route);
    }

    pub fn seen(&self) -> Vec<Seen> {
        lock(&self.shared.seen).clone()
    }

    pub fn requests(&self) -> u64 {
        self.shared.requests.load(Ordering::SeqCst)
    }
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

fn handle(stream: TcpStream, config: Arc<rustls::ServerConfig>, shared: &Shared) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(30)));
    let Ok(conn) = rustls::ServerConnection::new(config) else { return };
    let mut tls = rustls::StreamOwned::new(conn, stream);
    serve_one(&mut tls, shared);
    tls.conn.send_close_notify();
    let _ = tls.flush();
}

fn read_request(stream: &mut dyn Read) -> Option<Seen> {
    let mut reader = BufReader::new(stream);
    let mut first = String::new();
    reader.read_line(&mut first).ok()?;
    let (mut authorization, mut user_agent, mut length) = (None, None, 0usize);
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).ok()? == 0 || line.trim_end().is_empty() {
            break;
        }
        if let Some((name, value)) = line.trim_end().split_once(':') {
            match name.to_ascii_lowercase().as_str() {
                "authorization" => authorization = Some(value.trim().to_string()),
                "user-agent" => user_agent = Some(value.trim().to_string()),
                "content-length" => length = value.trim().parse().unwrap_or(0),
                _ => {}
            }
        }
    }
    let mut body = vec![0u8; length.min(1 << 20)];
    reader.read_exact(&mut body).ok()?;
    let mut words = first.split_whitespace();
    let method = words.next()?.to_string();
    let path = words.next()?.to_string();
    Some(Seen { method, path, authorization, user_agent, body: String::from_utf8_lossy(&body).into_owned() })
}

fn serve_one<S: Read + Write>(stream: &mut S, shared: &Shared) {
    let Some(seen) = read_request(stream) else { return };
    shared.requests.fetch_add(1, Ordering::SeqCst);
    lock(&shared.seen).push(seen.clone());
    let route = {
        let routes = lock(&shared.routes);
        routes
            .get(&(seen.path.clone(), seen.authorization.clone()))
            .or_else(|| routes.get(&(seen.path.clone(), None)))
            .cloned()
    };
    let route = match route {
        Some(route) => route,
        None if shared.fakes.load(Ordering::SeqCst) => fake_answer(&seen.path, seen.authorization.as_deref()),
        None => Route::status(404),
    };
    respond(stream, route);
}

fn respond(stream: &mut dyn Write, route: Route) {
    let head = |status: u16, extra: &str, len: usize| {
        format!("HTTP/1.1 {status} Status\r\n{extra}Content-Length: {len}\r\nConnection: close\r\n\r\n")
    };
    match route {
        Route::Answer { status, body, headers } => {
            let extra: String = headers.iter().map(|h| format!("{h}\r\n")).collect();
            let _ = stream.write_all(head(status, &extra, body.len()).as_bytes());
            let _ = stream.write_all(body.as_bytes());
        }
        Route::Redirect(location) => {
            let _ = stream.write_all(head(302, &format!("Location: {location}\r\n"), 0).as_bytes());
        }
        Route::Big(n) => {
            let _ = stream.write_all(head(200, "", n).as_bytes());
            let chunk = vec![b'x'; 64 << 10];
            let mut left = n;
            while left > 0 {
                let part = left.min(chunk.len());
                if stream.write_all(&chunk[..part]).is_err() {
                    break;
                }
                left -= part;
            }
        }
        Route::Slow(wait) => {
            std::thread::sleep(wait);
            let _ = stream.write_all(head(200, "", 2).as_bytes());
            let _ = stream.write_all(b"{}");
        }
    }
    let _ = stream.flush();
}

/// The token of an `Authorization` header and, for a basic pair, its user name.
fn token_of(authorization: Option<&str>) -> Option<(Option<String>, String)> {
    let value = authorization?;
    if let Some(token) = value.strip_prefix("Bearer ") {
        return Some((None, token.to_string()));
    }
    let pair = base64::engine::general_purpose::STANDARD.decode(value.strip_prefix("Basic ")?).ok()?;
    let pair = String::from_utf8(pair).ok()?;
    let (user, token) = pair.split_once(':')?;
    Some((Some(user.to_string()), token.to_string()))
}

/// What a git server tells of an empty repository, in git's smart HTTP protocol.
fn empty_repository() -> Route {
    let line = |payload: &str| format!("{:04x}{payload}", payload.len() + 4);
    let body = format!(
        "{}0000{}0000",
        line("# service=git-upload-pack\n"),
        line("0000000000000000000000000000000000000000 capabilities^{}\0agent=fake-git-host\n")
    );
    Route::Answer {
        status: 200,
        body,
        headers: vec![
            "Content-Type: application/x-git-upload-pack-advertisement".into(),
            "Cache-Control: no-cache".into(),
        ],
    }
}

/// A stable number for a login.
fn id_of(login: &str) -> u64 {
    login.bytes().fold(7u64, |h, b| h.wrapping_mul(31).wrapping_add(u64::from(b))) % 1_000_000
}

/// What the stand-in hosts answer: every host kind by its paths, for the tokens the stand-ins
/// handed out, and git's reading of any repository (an empty one) with a basic pair. A browser
/// sign-in's token reads repositories only on GitLab; a Bitbucket API token is taken only with
/// the account's e-mail.
pub fn fake_answer(path: &str, authorization: Option<&str>) -> Route {
    let path = path.split('?').next().unwrap_or(path);
    let signed = token_of(authorization);
    let me = signed.as_ref().and_then(|(_, t)| login_of(t));
    // Public pages first.
    if let Some(id) = path.strip_prefix("/api/v4/users/") {
        return Route::json(&format!(r#"{{"id":{id},"username":"user-{id}"}}"#));
    }
    if path == "/api/forgejo/v1/version" {
        return Route::status(404);
    }
    if path.ends_with("/info/refs") {
        return match (&signed, &me) {
            (Some((Some(_), _)), Some(_)) => empty_repository(),
            _ => Route::Answer {
                status: 401,
                body: String::new(),
                headers: vec!["WWW-Authenticate: Basic realm=\"fake-git-host\"".into()],
            },
        };
    }
    let Some((login, oauth)) = me else { return Route::status(401) };
    if let Some((user, token)) = &signed
        && crate::store::is_api_token(token)
        && !user.as_deref().is_some_and(|u| u.contains('@'))
    {
        return Route::status(401);
    }
    let id = id_of(&login);
    let user = |extra: &str| Route::json(&format!(r#"{{"login":"{login}","username":"{login}","id":{id}{extra}}}"#));
    match path {
        "/user" | "/api/v3/user" => Route::Answer {
            status: 200,
            body: format!(r#"{{"login":"{login}","id":{id},"email":null}}"#),
            headers: vec!["Content-Type: application/json".into(), "X-OAuth-Scopes: gist, repo, workflow".into()],
        },
        "/api/v4/user" if oauth => Route::Answer {
            status: 403,
            body: r#"{"error":"insufficient_scope"}"#.into(),
            headers: vec!["WWW-Authenticate: Bearer error=\"insufficient_scope\"".into()],
        },
        "/api/v4/user" => user(&format!(r#","email":"{login}@example.com""#)),
        "/api/v4/personal_access_tokens/self" => Route::json(r#"{"scopes":["api","write_repository"]}"#),
        "/oauth/token/info" => {
            Route::json(&format!(r#"{{"resource_owner_id":{id},"scope":["read_repository","write_repository"]}}"#))
        }
        "/2.0/user" => {
            Route::json(&format!(r#"{{"nickname":"{login}","account_id":"acc-{id}","display_name":"{login}"}}"#))
        }
        "/plugins/servlet/applinks/whoami" => Route::Answer { status: 200, body: login.clone(), headers: Vec::new() },
        "/api/v1/user" => user(&format!(r#","email":"{login}@noreply.127.0.0.1""#)),
        p if p.ends_with("/_apis/connectionData") => Route::json(&format!(
            r#"{{"authenticatedUser":{{"id":"id-{id}","providerDisplayName":"{login}","properties":{{"Account":{{"$type":"System.String","$value":"{login}@example.com"}}}}}}}}"#
        )),
        // Pull requests and who may own a new repository, of every kind.
        "/graphql" | "/api/graphql" => Route::json(&pulls::github()),
        p if p.starts_with("/api/v4/projects/") && p.ends_with("/merge_requests") => Route::json(&pulls::gitlab()),
        p if p.starts_with("/2.0/repositories/") && p.ends_with("/pullrequests") => Route::json(&pulls::bitbucket()),
        p if p.starts_with("/api/v1/repos/") && p.ends_with("/pulls") => Route::json(&pulls::gitea()),
        p if p.starts_with("/api/v1/repos/") && p.ends_with("/reviews") => {
            Route::json(&pulls::gitea_reviews(p.rsplit('/').nth(1).unwrap_or_default()))
        }
        p if p.contains("/_apis/git/repositories/") && p.ends_with("/pullrequests") => Route::json(&pulls::azure()),
        "/user/orgs" | "/api/v3/user/orgs" | "/api/v1/user/orgs" => Route::json(&pulls::orgs()),
        "/api/v4/groups" => Route::json(&pulls::groups()),
        p if p.ends_with("/_apis/projects") => Route::json(&pulls::projects()),
        _ => Route::status(404),
    }
}
