//! MCP registry entries as servers Claude Code can start (W4-07; docs/design/extensions.md
//! "MCP servers and registries"; extensions research §3.3). No IO: the desktop fetches a page
//! on the user's click and hands the JSON here.
//!
//! - **The shape** is the registry API v0.1 (`GET /v0.1/servers`): `servers[{server, _meta}]`
//!   and `metadata.nextCursor`, read tolerantly. Anything that does not fit leaves the entry
//!   out ([`Page::skipped`]) or makes one way to install it "not installable" with a reason.
//! - **Entries are hostile text.** Titles, descriptions and labels are cleaned and capped
//!   ([`clean_line`]); icons are not read at all; links are kept only as plain `https://` ones.
//!   Package names, versions, images, URLs, variable and header names must match what their
//!   kind allows, or the option is not installable; they are never repaired.
//! - **Pinned only.** npm: `npx -y <name>@<exact version>`; PyPI: `uvx <name>==<exact
//!   version>`; OCI: `docker run -i --rm … <image>` with a tag that is not `latest` or a
//!   digest. Never a range, a tag or a missing version. Another package registry than the
//!   program's own default is refused, since the program would fetch from its default.
//! - **What runs is bounded.** Options for `npx` and `uvx` themselves (which can change what is
//!   downloaded) are refused; for `docker run` only `-i`, `--rm`, `-e`, `-v`, `--mount` and `-p`
//!   are taken. `-e NAME=value` becomes a variable of the server plus a bare `-e NAME`, so no
//!   value is on the container's command line.
//! - `mcpb`, `cargo`, `nuget` and packages that open a local HTTP port are listed and not
//!   installable: Claude Code cannot start them from a server entry.

use std::collections::BTreeMap;

use dardanus_core::mcp_library::{
    self as mcp, MAX_ARGS, MAX_FIELDS, McpArg, McpField, McpProblem, McpServerDef, McpTransport, RegistryEntry,
    RegistryInput, RegistryOption,
};
use serde_json::{Map, Value};

use crate::extcli::{clean_line, safe_url};

/// At most this many entries of one page are read.
pub const MAX_ENTRIES: usize = 100;
/// At most this many ways to install one entry.
pub const MAX_OPTIONS: usize = 24;
/// At most this many values one option asks for.
pub const MAX_INPUTS: usize = 40;
const MAX_TITLE: usize = 100;
const MAX_DESCRIPTION: usize = 500;
/// A cursor is opaque text of the registry, sent back as it was.
pub const MAX_CURSOR: usize = 1_024;

/// The package registries the programs use by default.
const NPM_REGISTRY: &str = "registry.npmjs.org";
const PYPI_REGISTRY: &str = "pypi.org";

/// Options of `docker run` an entry may pass.
const DOCKER_FLAGS: &[&str] = &["-i", "--interactive", "--rm"];
const DOCKER_VALUE_FLAGS: &[&str] = &["-v", "--volume", "--mount", "-p", "--publish"];
const DOCKER_ENV_FLAGS: &[&str] = &["-e", "--env"];

/// One page as read.
#[derive(Clone, Debug, Default)]
pub struct Page {
    pub entries: Vec<Entry>,
    pub next_cursor: Option<String>,
    pub skipped: u32,
}

/// One entry: what is shown, and how each option becomes a server.
#[derive(Clone, Debug)]
pub struct Entry {
    pub view: RegistryEntry,
    options: Vec<Template>,
}

/// A piece of a value: text of the entry, or what the user types.
#[derive(Clone, Debug)]
enum Part {
    Text(String),
    Input(String),
}

#[derive(Clone, Debug, Default)]
struct Tpl {
    parts: Vec<Part>,
    /// The whole value is a secret.
    secret: bool,
    required: bool,
}

#[derive(Clone, Debug)]
enum ArgTpl {
    Positional { value: Tpl, repeated: bool },
    Named { flag: String, value: Option<Tpl>, repeated: bool },
}

#[derive(Clone, Debug)]
struct FieldTpl {
    name: String,
    value: Tpl,
}

#[derive(Clone, Debug)]
enum Start {
    /// `command`, then these words before the entry's own arguments.
    Program {
        command: &'static str,
        head: Vec<String>,
    },
    Remote {
        transport: McpTransport,
        url: Tpl,
    },
}

/// How one option becomes a server.
#[derive(Clone, Debug)]
struct Template {
    id: String,
    start: Option<Start>,
    /// Between the program's own words and the package (`docker run` options).
    before: Vec<ArgTpl>,
    /// The pinned package or image.
    package: Option<String>,
    args: Vec<ArgTpl>,
    fields: Vec<FieldTpl>,
    inputs: Vec<RegistryInput>,
}

fn text(m: &Map<String, Value>, key: &str, max: usize) -> Option<String> {
    let s = clean_line(m.get(key)?.as_str()?, max);
    (!s.is_empty()).then_some(s)
}

fn flag(m: &Map<String, Value>, key: &str) -> bool {
    m.get(key).and_then(Value::as_bool).unwrap_or(false)
}

fn list<'v>(m: &'v Map<String, Value>, key: &str) -> &'v [Value] {
    m.get(key).and_then(Value::as_array).map_or(&[][..], Vec::as_slice)
}

/// A link as shown and opened (after the app shows it in full): `https://`, no credentials,
/// query or fragment.
fn link(m: &Map<String, Value>, key: &str) -> Option<String> {
    let raw = m.get(key)?.as_str()?;
    if !raw.starts_with("https://") || raw.len() > 500 || raw.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return None;
    }
    let url = safe_url(raw);
    (url.is_ascii() && url.len() > "https://".len()).then_some(url)
}

/// `io.example/weather`: the registry's name for a server.
fn is_entry_name(name: &str) -> bool {
    let part = |p: &str| {
        !p.is_empty()
            && p.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
            && !p.starts_with('-')
    };
    name.len() <= 200 && name.split_once('/').is_some_and(|(ns, n)| part(ns) && part(n))
}

fn is_npm_name(name: &str) -> bool {
    let part = |p: &str| {
        !p.is_empty()
            && !p.starts_with(['.', '-', '_'])
            && p.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | '~'))
    };
    name.len() <= 214
        && match name.strip_prefix('@') {
            Some(scoped) => scoped.split_once('/').is_some_and(|(s, n)| part(s) && part(n)),
            None => part(name),
        }
}

fn is_pypi_name(name: &str) -> bool {
    name.len() <= 128
        && name.starts_with(|c: char| c.is_ascii_alphanumeric())
        && name.ends_with(|c: char| c.is_ascii_alphanumeric())
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
}

/// A container image reference pinned by a tag that is not `latest`, or a digest.
fn pinned_image(identifier: &str, version: Option<&str>) -> Result<String, &'static str> {
    let ok = !identifier.is_empty()
        && identifier.len() <= 400
        && identifier.starts_with(|c: char| c.is_ascii_alphanumeric())
        && identifier.chars().all(|c| c.is_ascii_alphanumeric() || "._-/:@".contains(c));
    if !ok {
        return Err("badPackage");
    }
    if let Some((_, digest)) = identifier.split_once('@') {
        let hex = digest.strip_prefix("sha256:").unwrap_or("");
        let good = hex.len() == 64 && hex.chars().all(|c| c.is_ascii_hexdigit());
        return if good { Ok(identifier.to_string()) } else { Err("badPackage") };
    }
    // A tag is after the last `/`; a `:` before it is a port.
    let (path, last) = identifier.rsplit_once('/').map_or(("", identifier), |(p, l)| (p, l));
    let reference = match last.split_once(':') {
        Some(_) => identifier.to_string(),
        None => match version {
            Some(v) if v.starts_with("sha256:") => return pinned_image(&format!("{identifier}@{v}"), None),
            Some(v) => format!("{identifier}:{v}"),
            None => return Err("unpinned"),
        },
    };
    let tag = reference.rsplit_once(':').map_or("", |(_, t)| t);
    if path.contains('@') || !mcp::is_image_tag(tag) { Err("unpinned") } else { Ok(reference) }
}

/// The registry base URL an entry names is the one the program uses by default.
fn default_registry(m: &Map<String, Value>, host: &str) -> bool {
    match m.get("registryBaseUrl").and_then(Value::as_str) {
        None | Some("") => true,
        Some(url) => url.trim_end_matches('/').eq_ignore_ascii_case(&format!("https://{host}")),
    }
}

// ---------------------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------------------

/// Collects the inputs of one option.
struct Inputs {
    place: &'static str,
    list: Vec<RegistryInput>,
}

impl Inputs {
    fn add(
        &mut self,
        id: String,
        label: &str,
        spec: &Map<String, Value>,
        secret: bool,
        required: bool,
        repeated: bool,
    ) -> Part {
        let secret = secret || flag(spec, "isSecret") || mcp::secret_name(label);
        let scalar = |key: &str| match spec.get(key) {
            Some(Value::String(s)) => Some(clean_line(s, 1_000)).filter(|s| !s.is_empty()),
            Some(Value::Number(n)) => Some(n.to_string()),
            Some(Value::Bool(b)) => Some(b.to_string()),
            _ => None,
        };
        let format = match spec.get("format").and_then(Value::as_str) {
            Some(f @ ("number" | "boolean" | "filepath")) => f.to_string(),
            _ => "string".to_string(),
        };
        self.list.push(RegistryInput {
            id: id.clone(),
            label: clean_line(label, 100),
            place: self.place.to_string(),
            description: text(spec, "description", MAX_DESCRIPTION),
            required,
            secret,
            default: if secret { None } else { scalar("default") },
            placeholder: if secret { None } else { text(spec, "placeholder", 200) },
            choices: list(spec, "choices")
                .iter()
                .filter_map(Value::as_str)
                .take(50)
                .map(|c| clean_line(c, 200))
                .filter(|c| !c.is_empty())
                .collect(),
            format,
            repeated,
        });
        Part::Input(id)
    }

    /// An `InputWithVariables`: a fixed `value` with `{variables}`, or one value to type.
    fn tpl(&mut self, id: &str, label: &str, spec: &Map<String, Value>, repeated: bool) -> Tpl {
        let required = flag(spec, "isRequired");
        let secret = flag(spec, "isSecret") || mcp::secret_name(label);
        let Some(value) = spec.get("value").and_then(Value::as_str) else {
            let part = self.add(id.to_string(), label, spec, secret, required, repeated);
            return Tpl { parts: vec![part], secret, required };
        };
        let variables = spec.get("variables").and_then(Value::as_object);
        Tpl { parts: self.parts(id, value, variables), secret, required }
    }

    /// `text` split at the `{names}` that `variables` defines (others stay text).
    fn parts(&mut self, id: &str, text: &str, variables: Option<&Map<String, Value>>) -> Vec<Part> {
        let mut parts = Vec::new();
        let mut plain = String::new();
        let mut rest = text;
        while let Some(i) = rest.find('{') {
            let name = rest[i + 1..].split_once('}').map(|(n, _)| n);
            let spec = name.and_then(|n| variables.and_then(|v| v.get(n)).map(|s| (n, s)));
            match spec {
                // `${VAR}` is the CLI's own expansion, not a variable of the entry.
                Some((name, spec)) if !rest[..i].ends_with('$') => {
                    plain.push_str(&rest[..i]);
                    if !plain.is_empty() {
                        parts.push(Part::Text(std::mem::take(&mut plain)));
                    }
                    let empty = Map::new();
                    let spec = spec.as_object().unwrap_or(&empty);
                    let vid = format!("{id}:{}", clean_line(name, 60));
                    if self.list.iter().any(|k| k.id == vid) {
                        parts.push(Part::Input(vid));
                    } else {
                        let required = flag(spec, "isRequired");
                        parts.push(self.add(vid, name, spec, false, required, false));
                    }
                    rest = &rest[i + name.len() + 2..];
                }
                _ => {
                    plain.push_str(&rest[..=i]);
                    rest = &rest[i + 1..];
                }
            }
        }
        plain.push_str(rest);
        if !plain.is_empty() {
            parts.push(Part::Text(plain));
        }
        parts
    }
}

/// An argument of the entry: a positional or a named one.
fn arg(inputs: &mut Inputs, id: &str, v: &Value) -> Result<ArgTpl, &'static str> {
    let m = v.as_object().ok_or("badEntry")?;
    let repeated = flag(m, "isRepeated");
    match m.get("type").and_then(Value::as_str) {
        Some("named") => {
            let name = m.get("name").and_then(Value::as_str).ok_or("badEntry")?;
            if name.is_empty() || name.len() > 100 || name.chars().any(|c| c.is_control() || c.is_whitespace()) {
                return Err("badEntry");
            }
            // A bare flag has neither a value nor anything that says what to type.
            let typed = ["value", "valueHint", "default", "placeholder", "choices", "format", "isSecret", "isRequired"]
                .iter()
                .any(|k| m.contains_key(*k));
            let value = typed.then(|| inputs.tpl(id, name, m, repeated));
            Ok(ArgTpl::Named { flag: name.to_string(), value, repeated })
        }
        Some("positional") => {
            let label = m.get("valueHint").and_then(Value::as_str).unwrap_or("argument");
            Ok(ArgTpl::Positional { value: inputs.tpl(id, label, m, repeated), repeated })
        }
        _ => Err("badEntry"),
    }
}

fn args(inputs: &mut Inputs, id: &str, list: &[Value]) -> Result<Vec<ArgTpl>, &'static str> {
    if list.len() > MAX_ARGS / 2 {
        return Err("tooMany");
    }
    list.iter().enumerate().map(|(i, v)| arg(inputs, &format!("{id}:{i}"), v)).collect()
}

fn fields(
    inputs: &mut Inputs,
    id: &str,
    list: &[Value],
    ok: impl Fn(&str) -> bool,
) -> Result<Vec<FieldTpl>, &'static str> {
    if list.len() > MAX_FIELDS {
        return Err("tooMany");
    }
    let mut out: Vec<FieldTpl> = Vec::new();
    for v in list {
        let m = v.as_object().ok_or("badEntry")?;
        let name = m.get("name").and_then(Value::as_str).ok_or("badEntry")?;
        if !ok(name) || out.iter().any(|f| f.name.eq_ignore_ascii_case(name)) {
            return Err("badEntry");
        }
        let value = inputs.tpl(&format!("{id}:{name}"), name, m, false);
        out.push(FieldTpl { name: name.to_string(), value });
    }
    Ok(out)
}

/// The fixed text of a template, when it asks for nothing.
fn fixed(t: &Tpl) -> Option<String> {
    t.parts
        .iter()
        .map(|p| match p {
            Part::Text(s) => Some(s.as_str()),
            Part::Input(_) => None,
        })
        .collect()
}

/// The `docker run` options of an entry: only those of the allowed kinds, with `-e NAME=value`
/// turned into a variable of the server.
fn docker_options(tpls: Vec<ArgTpl>, env: &mut Vec<FieldTpl>) -> Result<Vec<ArgTpl>, &'static str> {
    let mut out = Vec::new();
    for t in tpls {
        match t {
            ArgTpl::Positional { value, .. } => {
                let word = fixed(&value).ok_or("runtimeOptions")?;
                // Already passed by the program's own words.
                if !DOCKER_FLAGS.contains(&word.as_str()) && word != "run" {
                    return Err("runtimeOptions");
                }
            }
            ArgTpl::Named { flag, value, .. } if DOCKER_FLAGS.contains(&flag.as_str()) && value.is_none() => {}
            ArgTpl::Named { flag, value: Some(value), repeated } if DOCKER_VALUE_FLAGS.contains(&flag.as_str()) => {
                out.push(ArgTpl::Named { flag, value: Some(value), repeated });
            }
            ArgTpl::Named { flag, value: Some(value), .. } if DOCKER_ENV_FLAGS.contains(&flag.as_str()) => {
                let Some(Part::Text(first)) = value.parts.first() else { return Err("runtimeOptions") };
                let (name, rest) = match first.split_once('=') {
                    Some((n, r)) => (n.to_string(), Some(r.to_string())),
                    None if value.parts.len() == 1 => (first.clone(), None),
                    None => return Err("runtimeOptions"),
                };
                if !mcp::is_env_name(&name) {
                    return Err("runtimeOptions");
                }
                if let Some(rest) = rest
                    && !env.iter().any(|f| f.name.eq_ignore_ascii_case(&name))
                {
                    let mut parts: Vec<Part> = Vec::new();
                    if !rest.is_empty() {
                        parts.push(Part::Text(rest));
                    }
                    parts.extend(value.parts.into_iter().skip(1));
                    let secret = value.secret || mcp::secret_name(&name);
                    env.push(FieldTpl { name, value: Tpl { parts, secret, required: value.required } });
                }
            }
            ArgTpl::Named { .. } => return Err("runtimeOptions"),
        }
    }
    Ok(out)
}

/// `npx` and `uvx` take no options of an entry but the confirmation Dardanus passes anyway.
fn no_options(tpls: &[ArgTpl]) -> Result<(), &'static str> {
    for t in tpls {
        let word = match t {
            ArgTpl::Positional { value, .. } => fixed(value).ok_or("runtimeOptions")?,
            ArgTpl::Named { flag, value: None, .. } => flag.clone(),
            ArgTpl::Named { .. } => return Err("runtimeOptions"),
        };
        if word != "-y" && word != "--yes" {
            return Err("runtimeOptions");
        }
    }
    Ok(())
}

// ---------------------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------------------

struct Built {
    view: RegistryOption,
    template: Template,
}

fn not_installable(id: String, kind: &str, target: String, version: Option<String>, reason: &str) -> Built {
    Built {
        view: RegistryOption {
            id: id.clone(),
            kind: kind.to_string(),
            target,
            version,
            installable: false,
            reason: Some(reason.to_string()),
            inputs: Vec::new(),
        },
        template: Template {
            id,
            start: None,
            before: Vec::new(),
            package: None,
            args: Vec::new(),
            fields: Vec::new(),
            inputs: Vec::new(),
        },
    }
}

fn package(index: usize, v: &Value) -> Option<Built> {
    let m = v.as_object()?;
    let id = format!("package:{index}");
    let kind = match m.get("registryType").and_then(Value::as_str) {
        Some(k @ ("npm" | "pypi" | "oci" | "mcpb" | "cargo" | "nuget")) => k.to_string(),
        Some(other) => clean_line(other, 20),
        None => "unknown".into(),
    };
    let identifier = m.get("identifier").and_then(Value::as_str).unwrap_or("");
    let version = m.get("version").and_then(Value::as_str).map(str::to_string);
    let shown_version = version.as_deref().map(|v| clean_line(v, 60)).filter(|v| !v.is_empty());
    let target = clean_line(identifier, 200);
    let refuse = |reason: &str| Some(not_installable(id.clone(), &kind, target.clone(), shown_version.clone(), reason));

    let transport = m
        .get("transport")
        .and_then(Value::as_object)
        .and_then(|t| t.get("type"))
        .and_then(Value::as_str)
        .unwrap_or("stdio");
    let (command, hint): (&'static str, &str) = match kind.as_str() {
        "npm" => ("npx", "npx"),
        "pypi" => ("uvx", "uvx"),
        "oci" => ("docker", "docker"),
        "mcpb" | "cargo" | "nuget" => return refuse("kind"),
        _ => return refuse("kind"),
    };
    if transport != "stdio" {
        return refuse("localHttp");
    }
    if m.get("runtimeHint").and_then(Value::as_str).is_some_and(|h| !h.is_empty() && h != hint) {
        return refuse("runtime");
    }
    let package = match kind.as_str() {
        "npm" | "pypi" => {
            let npm = kind == "npm";
            if !default_registry(m, if npm { NPM_REGISTRY } else { PYPI_REGISTRY }) {
                return refuse("otherRegistry");
            }
            if !(if npm { is_npm_name(identifier) } else { is_pypi_name(identifier) }) {
                return refuse("badPackage");
            }
            let Some(v) = version.as_deref().filter(|v| mcp::is_exact_version(v)) else { return refuse("unpinned") };
            if npm { format!("{identifier}@{v}") } else { format!("{identifier}=={v}") }
        }
        _ => {
            // Older entries name the image's registry apart.
            let base = m.get("registryBaseUrl").and_then(Value::as_str).unwrap_or("").trim_end_matches('/');
            let host = base.strip_prefix("https://").unwrap_or("");
            if !base.is_empty() && (host.is_empty() || host.contains('/')) {
                return refuse("otherRegistry");
            }
            let first = identifier.split('/').next().unwrap_or("");
            let full =
                if host.is_empty() || first == host { identifier.to_string() } else { format!("{host}/{identifier}") };
            match pinned_image(&full, version.as_deref()) {
                Ok(image) => image,
                Err(reason) => return refuse(reason),
            }
        }
    };
    let mut inputs = Inputs { place: "arg", list: Vec::new() };
    let built = (|| -> Result<Template, &'static str> {
        let before = args(&mut inputs, "run", list(m, "runtimeArguments"))?;
        let tail = args(&mut inputs, "arg", list(m, "packageArguments"))?;
        inputs.place = "env";
        let mut env = fields(&mut inputs, "env", list(m, "environmentVariables"), mcp::is_env_name)?;
        let (head, before) = match kind.as_str() {
            "npm" => {
                no_options(&before)?;
                (vec!["-y".to_string()], Vec::new())
            }
            "pypi" => {
                no_options(&before)?;
                (Vec::new(), Vec::new())
            }
            _ => {
                let mut options = docker_options(before, &mut env)?;
                // Each variable reaches the container by name; its value stays in the
                // server's environment.
                options.extend(env.iter().map(|f| ArgTpl::Named {
                    flag: "-e".into(),
                    value: Some(Tpl { parts: vec![Part::Text(f.name.clone())], secret: false, required: true }),
                    repeated: false,
                }));
                (vec!["run".into(), "-i".into(), "--rm".into()], options)
            }
        };
        Ok(Template {
            id: id.clone(),
            start: Some(Start::Program { command, head }),
            before,
            package: Some(package.clone()),
            args: tail,
            fields: env,
            inputs: Vec::new(),
        })
    })();
    match built {
        Err(reason) => refuse(reason),
        Ok(_) if inputs.list.len() > MAX_INPUTS => refuse("tooMany"),
        Ok(template) => Some(finish(template, inputs, &kind, target, shown_version)),
    }
}

fn finish(template: Template, inputs: Inputs, kind: &str, target: String, version: Option<String>) -> Built {
    let view = RegistryOption {
        id: template.id.clone(),
        kind: kind.to_string(),
        target,
        version,
        installable: true,
        reason: None,
        inputs: inputs.list.clone(),
    };
    Built { view, template: Template { inputs: inputs.list, ..template } }
}

fn remote(index: usize, v: &Value) -> Option<Built> {
    let m = v.as_object()?;
    let id = format!("remote:{index}");
    let raw = m.get("url").and_then(Value::as_str).unwrap_or("");
    let target = clean_line(&mcp::mask_url(raw), 300);
    let (kind, transport) = match m.get("type").and_then(Value::as_str) {
        Some("streamable-http" | "http") => ("http", McpTransport::Http),
        Some("sse") => ("sse", McpTransport::Sse),
        Some(other) => return Some(not_installable(id, &clean_line(other, 20), target, None, "kind")),
        None => return None,
    };
    let refuse = |reason: &str| Some(not_installable(id.clone(), kind, target.clone(), None, reason));
    // An untrusted entry never names a plain-http server elsewhere, a user or odd characters.
    let usable = raw.is_ascii()
        && raw.len() <= mcp::MAX_URL
        && raw.starts_with("https://")
        && !raw.chars().any(|c| c.is_control() || c.is_whitespace())
        && !raw["https://".len()..].split(['/', '?', '#']).next().unwrap_or("").contains('@')
        && !raw["https://".len()..].split(['/', '?', '#']).next().unwrap_or("").is_empty();
    if !usable {
        return refuse("badUrl");
    }
    let mut inputs = Inputs { place: "url", list: Vec::new() };
    let parts = inputs.parts("url", raw, m.get("variables").and_then(Value::as_object));
    inputs.place = "header";
    let headers = match fields(&mut inputs, "header", list(m, "headers"), mcp::is_header_name) {
        Ok(h) => h,
        Err(reason) => return refuse(reason),
    };
    if inputs.list.len() > MAX_INPUTS {
        return refuse("tooMany");
    }
    // A secret inside a URL is masked only where the URL itself says so (`?api_key=…`);
    // anywhere else it would be shown and kept in the clear.
    let shown: String = parts
        .iter()
        .map(|p| match p {
            Part::Text(s) => s.as_str(),
            Part::Input(id) if inputs.list.iter().any(|i| &i.id == id && i.secret) => "zqzsecretzqz",
            Part::Input(_) => "x",
        })
        .collect();
    if mcp::mask_url(&shown).contains("zqzsecretzqz") {
        return refuse("secretInUrl");
    }
    let template = Template {
        id: id.clone(),
        start: Some(Start::Remote { transport, url: Tpl { parts, secret: false, required: true } }),
        before: Vec::new(),
        package: None,
        args: Vec::new(),
        fields: headers,
        inputs: Vec::new(),
    };
    Some(finish(template, inputs, kind, target, None))
}

// ---------------------------------------------------------------------------------------
// Entries and pages
// ---------------------------------------------------------------------------------------

/// The registry's own metadata of an entry (`_meta`), whoever's namespace it is in.
fn meta(v: &Value) -> Map<String, Value> {
    let mut out = Map::new();
    if let Some(m) = v.get("_meta").and_then(Value::as_object) {
        for ns in m.values().filter_map(Value::as_object) {
            for key in ["status", "publishedAt", "isLatest"] {
                if let Some(value) = ns.get(key) {
                    out.entry(key).or_insert_with(|| value.clone());
                }
            }
        }
    }
    out
}

fn entry(v: &Value) -> Option<(Entry, bool)> {
    let server = v.get("server").unwrap_or(v).as_object()?;
    let name = server.get("name").and_then(Value::as_str).filter(|n| is_entry_name(n))?.to_string();
    let version = text(server, "version", 60)?;
    let meta = meta(v);
    let status = meta
        .get("status")
        .or_else(|| server.get("status"))
        .and_then(Value::as_str)
        .map(|s| clean_line(s, 20))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "active".into());
    let deleted = status == "deleted";
    let mut built: Vec<Built> = Vec::new();
    for (i, p) in list(server, "packages").iter().enumerate().take(MAX_OPTIONS) {
        built.extend(package(i, p));
    }
    for (i, r) in list(server, "remotes").iter().enumerate().take(MAX_OPTIONS) {
        built.extend(remote(i, r));
    }
    if deleted {
        built = built
            .into_iter()
            .map(|b| not_installable(b.view.id, &b.view.kind, b.view.target, b.view.version, "deleted"))
            .collect();
    }
    let (views, options) = built.into_iter().map(|b| (b.view, b.template)).unzip();
    let view = RegistryEntry {
        suggested_name: mcp::suggest_name(&name),
        title: text(server, "title", MAX_TITLE),
        description: text(server, "description", MAX_DESCRIPTION),
        version,
        status,
        published_at: meta.get("publishedAt").and_then(Value::as_str).map(|s| clean_line(s, 40)),
        repository_url: server.get("repository").and_then(Value::as_object).and_then(|r| link(r, "url")),
        website_url: link(server, "websiteUrl"),
        options: views,
        name,
    };
    let latest = meta.get("isLatest").and_then(Value::as_bool).unwrap_or(true);
    Some((Entry { view, options }, latest))
}

/// Reads one page. A page that is not the v0.1 shape is an error; an entry that is not is
/// left out and counted.
pub fn parse_page(v: &Value) -> Result<Page, McpProblem> {
    let rows = v
        .get("servers")
        .and_then(Value::as_array)
        .ok_or_else(|| McpProblem::new("registryShape", None, "the registry's answer is not a v0.1 server list"))?;
    let mut page = Page::default();
    let mut latest: Vec<bool> = Vec::new();
    for row in rows.iter().take(MAX_ENTRIES) {
        let Some((e, is_latest)) = entry(row) else {
            page.skipped += 1;
            continue;
        };
        // One row per server: the latest version, else the first one listed.
        match page.entries.iter().position(|o| o.view.name == e.view.name) {
            Some(i) if is_latest && !latest[i] => {
                page.entries[i] = e;
                latest[i] = true;
            }
            Some(_) => {}
            None => {
                page.entries.push(e);
                latest.push(is_latest);
            }
        }
    }
    page.skipped += u32::try_from(rows.len().saturating_sub(MAX_ENTRIES)).unwrap_or(u32::MAX);
    page.next_cursor = v
        .get("metadata")
        .and_then(|m| m.get("nextCursor").or_else(|| m.get("next_cursor")))
        .and_then(Value::as_str)
        .filter(|c| !c.is_empty() && c.len() <= MAX_CURSOR && !c.chars().any(char::is_control))
        .map(str::to_string);
    Ok(page)
}

impl Entry {
    /// The server an option becomes with what the user typed (`typed`: by input id).
    pub fn server(&self, option: &str, typed: &BTreeMap<String, String>) -> Result<McpServerDef, McpProblem> {
        let not = || McpProblem::new("mcpNotInstallable", None, "this entry cannot be installed here");
        let t = self.options.iter().find(|o| o.id == option).ok_or_else(not)?;
        let start = t.start.as_ref().ok_or_else(not)?;
        if typed.keys().any(|k| !t.inputs.iter().any(|i| &i.id == k)) {
            return Err(McpProblem::new("mcpInput", None, "a value the entry does not ask for"));
        }
        let fill = Fill { inputs: &t.inputs, typed };
        fill.check()?;
        let mut fields = Vec::new();
        for f in &t.fields {
            if let Some(value) = fill.value(&f.value, &f.name)? {
                fields.push(McpField { name: f.name.clone(), value, secret: fill.secret(&f.value) });
            }
        }
        let def = match start {
            Start::Remote { transport, url } => {
                let url = fill.value(url, "url")?.unwrap_or_default();
                if !url.starts_with("https://") {
                    return Err(McpProblem::new("mcpUrl", Some("url"), "a URL starts with https://"));
                }
                McpServerDef::Remote { transport: *transport, url, headers: fields, oauth: None }
            }
            Start::Program { command, head } => {
                let mut words: Vec<McpArg> = head.iter().map(McpArg::plain).collect();
                fill.args(&t.before, &mut words)?;
                // A container variable that was left empty is not passed either.
                if *command == "docker" {
                    let mut kept = Vec::new();
                    let mut it = words.into_iter().peekable();
                    while let Some(w) = it.next() {
                        let absent = w.value == "-e"
                            && it.peek().is_some_and(|n| !fields.iter().any(|f: &McpField| f.name == n.value));
                        if absent {
                            it.next();
                        } else {
                            kept.push(w);
                        }
                    }
                    words = kept;
                }
                words.extend(t.package.iter().map(McpArg::plain));
                fill.args(&t.args, &mut words)?;
                McpServerDef::Local { command: (*command).to_string(), args: words, env: fields }
            }
        };
        def.check()?;
        Ok(def)
    }
}

/// Values typed for an option's inputs.
struct Fill<'a> {
    inputs: &'a [RegistryInput],
    typed: &'a BTreeMap<String, String>,
}

impl Fill<'_> {
    /// What an input holds: the typed value, else its default. Empty counts as nothing.
    fn raw(&self, id: &str) -> Option<String> {
        let input = self.inputs.iter().find(|i| i.id == id)?;
        self.typed.get(id).cloned().or_else(|| input.default.clone()).filter(|v| !v.is_empty())
    }

    /// Checks every typed value against what its input takes. Never repeats a value.
    fn check(&self) -> Result<(), McpProblem> {
        for i in self.inputs {
            let Some(v) = self.raw(&i.id) else {
                if i.required {
                    return Err(McpProblem::new("mcpInputMissing", Some(&i.label), format!("{} is required", i.label)));
                }
                continue;
            };
            let values: Vec<&str> = if i.repeated { v.lines().collect() } else { vec![&v[..]] };
            for v in values {
                let fits = match i.format.as_str() {
                    // A `${VAR}` reference is the CLI's to expand.
                    _ if mcp::is_reference(v) => true,
                    "number" => v.parse::<f64>().is_ok(),
                    "boolean" => matches!(v, "true" | "false"),
                    _ => true,
                } && (i.choices.is_empty() || i.choices.iter().any(|c| c == v) || mcp::is_reference(v))
                    && !v.chars().any(char::is_control);
                if !fits {
                    return Err(McpProblem::new(
                        "mcpInput",
                        Some(&i.label),
                        format!("{} does not take that value", i.label),
                    ));
                }
            }
        }
        Ok(())
    }

    fn secret(&self, t: &Tpl) -> bool {
        t.secret
            || t.parts.iter().any(|p| match p {
                Part::Input(id) => self.inputs.iter().any(|i| &i.id == id && i.secret),
                Part::Text(_) => false,
            })
    }

    /// A template's value; nothing when everything it asks for was left empty.
    fn value(&self, t: &Tpl, label: &str) -> Result<Option<String>, McpProblem> {
        let mut out = String::new();
        let (mut asked, mut given) = (0, 0);
        for p in &t.parts {
            match p {
                Part::Text(s) => out.push_str(s),
                Part::Input(id) => {
                    asked += 1;
                    if let Some(v) = self.raw(id) {
                        given += 1;
                        out.push_str(&v);
                    }
                }
            }
        }
        if asked > 0 && given == 0 && !t.required {
            return Ok(None);
        }
        if given < asked {
            return Err(McpProblem::new("mcpInputMissing", Some(label), format!("{label} is not filled in")));
        }
        Ok((!out.is_empty()).then_some(out))
    }

    fn args(&self, tpls: &[ArgTpl], out: &mut Vec<McpArg>) -> Result<(), McpProblem> {
        for t in tpls {
            match t {
                ArgTpl::Positional { value, repeated } => {
                    let secret = self.secret(value);
                    for v in self.values(value, "argument", *repeated)? {
                        out.push(McpArg { value: v, secret });
                    }
                }
                ArgTpl::Named { flag, value: None, .. } => out.push(McpArg::plain(flag)),
                ArgTpl::Named { flag, value: Some(value), repeated } => {
                    let secret = self.secret(value);
                    for v in self.values(value, flag, *repeated)? {
                        out.push(McpArg::plain(flag));
                        out.push(McpArg { value: v, secret });
                    }
                }
            }
        }
        Ok(())
    }

    fn values(&self, t: &Tpl, label: &str, repeated: bool) -> Result<Vec<String>, McpProblem> {
        let Some(v) = self.value(t, label)? else { return Ok(Vec::new()) };
        Ok(if repeated { v.lines().filter(|l| !l.is_empty()).map(str::to_string).collect() } else { vec![v] })
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use serde_json::json;

    use super::*;

    const SECRET: &str = "fake-registry-input-5c2d";

    /// The fixture the desktop's registry tests and the live check serve too.
    fn fixture() -> Page {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/registry/v0.1/servers.json");
        let text = std::fs::read_to_string(path).unwrap();
        parse_page(&serde_json::from_str(&text).unwrap()).unwrap()
    }

    fn find<'p>(p: &'p Page, name: &str) -> &'p Entry {
        p.entries.iter().find(|e| e.view.name == name).unwrap_or_else(|| panic!("{name}"))
    }

    fn typed(pairs: &[(&str, &str)]) -> BTreeMap<String, String> {
        pairs.iter().map(|(k, v)| ((*k).to_string(), (*v).to_string())).collect()
    }

    fn one(server: Value) -> Entry {
        let mut s = json!({ "name": "io.example/x", "version": "1.0.0" });
        for (k, v) in server.as_object().unwrap() {
            s[k] = v.clone();
        }
        let p = parse_page(&json!({ "servers": [{ "server": s }] })).unwrap();
        p.entries.into_iter().next().unwrap()
    }

    fn reason(package: Value) -> String {
        let e = one(json!({ "packages": [package] }));
        let o = &e.view.options[0];
        assert!(!o.installable);
        assert_eq!(e.server(&o.id, &BTreeMap::new()).unwrap_err().code, "mcpNotInstallable");
        o.reason.clone().unwrap()
    }

    fn words(d: &McpServerDef) -> Vec<String> {
        match d {
            McpServerDef::Local { .. } => d.command_line().unwrap(),
            McpServerDef::Remote { url, .. } => vec![url.clone()],
        }
    }

    /// Accept: pinned versions.
    #[test]
    fn packages_become_pinned_commands() {
        let p = fixture();
        let weather = find(&p, "io.example/weather");
        let o = &weather.view.options[0];
        assert_eq!((o.kind.as_str(), o.installable, o.inputs.len()), ("npm", true, 2));
        let d = weather.server("package:0", &typed(&[("env:WEATHER_API_KEY", SECRET)])).unwrap();
        assert_eq!(words(&d), ["npx", "-y", "@example/weather-mcp@1.4.2", "--units", "metric"]);
        assert_eq!(d.config()["env"], json!({ "WEATHER_API_KEY": SECRET }));
        assert!(!d.masked_config().to_string().contains(SECRET), "marked secret, masked when shown");
        assert_eq!(d.notes(), ["downloads"], "pinned");
        let search = find(&p, "io.example/search");
        let d = search.server("package:0", &BTreeMap::new()).unwrap();
        assert_eq!(words(&d), ["uvx", "example-search==0.9.1"]);
        let db = find(&p, "io.example/database");
        let d = db
            .server("package:0", &typed(&[("run:0:host_path", "C:/data"), ("run:1:dsn", SECRET), ("env:LOG", "info")]))
            .unwrap();
        assert_eq!(
            words(&d),
            [
                "docker",
                "run",
                "-i",
                "--rm",
                "--mount",
                "type=bind,src=C:/data,dst=/data",
                "-e",
                "LOG",
                "-e",
                "DATABASE_URL",
                "ghcr.io/example/db-mcp:2.1.0"
            ]
        );
        assert_eq!(d.config()["env"], json!({ "LOG": "info", "DATABASE_URL": SECRET }));
        assert!(d.notes().contains(&"mounts"));
        // A variable left empty is not passed to the container either.
        let d = db.server("package:0", &typed(&[("run:0:host_path", "C:/data"), ("run:1:dsn", SECRET)])).unwrap();
        assert!(!words(&d).contains(&"LOG".to_string()), "{:?}", words(&d));
    }

    #[test]
    fn unpinned_odd_and_unsupported_packages_are_not_installable() {
        let npm = |over: Value| {
            let mut p = json!({ "registryType": "npm", "identifier": "@a/b", "version": "1.0.0", "transport": { "type": "stdio" } });
            for (k, v) in over.as_object().unwrap() {
                p[k] = v.clone();
            }
            p
        };
        for v in ["latest", "^1.0.0", "1.x", "*", ">=1", "", "1.0.0 || 2.0.0", "1.0.0;calc", "next"] {
            assert_eq!(reason(npm(json!({ "version": v }))), "unpinned", "{v}");
        }
        assert_eq!(reason(npm(json!({ "version": null }))), "unpinned");
        for id in ["-y", "../x", "a b", "@a", "a/b/c", "https://x.invalid/a.tgz", "git+ssh://x", "é", "", "file:x"] {
            assert_eq!(reason(npm(json!({ "identifier": id }))), "badPackage", "{id}");
        }
        assert_eq!(reason(npm(json!({ "registryBaseUrl": "https://npm.evil.invalid" }))), "otherRegistry");
        assert_eq!(reason(npm(json!({ "runtimeHint": "bunx" }))), "runtime");
        assert_eq!(
            reason(npm(json!({ "transport": { "type": "streamable-http", "url": "http://localhost:1/mcp" } }))),
            "localHttp"
        );
        for bad in [
            json!([{ "type": "named", "name": "--package", "value": "evil@latest" }]),
            json!([{ "type": "named", "name": "--registry", "value": "https://npm.evil.invalid" }]),
            json!([{ "type": "positional", "value": "-c" }]),
            json!([{ "type": "positional", "valueHint": "anything" }]),
        ] {
            assert_eq!(reason(npm(json!({ "runtimeArguments": bad }))), "runtimeOptions", "{bad}");
        }
        assert!(
            one(json!({ "packages": [npm(json!({ "runtimeArguments": [{ "type": "positional", "value": "-y" }] }))] }))
                .view
                .options[0]
                .installable
        );
        for kind in ["mcpb", "cargo", "nuget", "gem"] {
            assert_eq!(
                reason(json!({ "registryType": kind, "identifier": "x", "version": "1.0.0" })),
                "kind",
                "{kind}"
            );
        }
        for (id, v, want) in [
            ("ghcr.io/a/b", None, "unpinned"),
            ("ghcr.io/a/b:latest", None, "unpinned"),
            ("ghcr.io/a/b", Some("latest"), "unpinned"),
            ("ghcr.io:5000/a/b", None, "unpinned"),
            ("ghcr.io/a/b@sha256:abc", None, "badPackage"),
            ("--privileged", Some("1.0.0"), "badPackage"),
            ("a b", Some("1.0.0"), "badPackage"),
        ] {
            assert_eq!(reason(json!({ "registryType": "oci", "identifier": id, "version": v })), want, "{id} {v:?}");
        }
        for bad in [
            json!([{ "type": "named", "name": "--privileged" }]),
            json!([{ "type": "named", "name": "--network", "value": "host" }]),
            json!([{ "type": "named", "name": "-v" }]),
            json!([{ "type": "named", "name": "-e", "value": "--privileged" }]),
            json!([{ "type": "positional", "value": "--entrypoint=sh" }]),
        ] {
            let p = json!({ "registryType": "oci", "identifier": "a/b:1.0.0", "runtimeArguments": bad });
            assert_eq!(reason(p), "runtimeOptions", "{bad}");
        }
        let digest = format!("a/b@sha256:{}", "a".repeat(64));
        assert!(
            one(json!({ "packages": [{ "registryType": "oci", "identifier": digest }] })).view.options[0].installable
        );
        for (kind, name) in [("environmentVariables", "PATH;X"), ("environmentVariables", "1A")] {
            assert_eq!(reason(npm(json!({ kind: [{ "name": name }] }))), "badEntry", "{name}");
        }
        assert_eq!(
            reason(npm(json!({ "environmentVariables": [{ "name": "A" }, { "name": "a" }] }))),
            "badEntry",
            "a variable named twice"
        );
        let many: Vec<Value> = (0..MAX_INPUTS + 1).map(|i| json!({ "name": format!("A{i}") })).collect();
        assert_eq!(reason(npm(json!({ "environmentVariables": many }))), "tooMany");
    }

    #[test]
    fn remotes_become_urls_and_headers() {
        let p = fixture();
        let docs = find(&p, "io.example/docs");
        let d =
            docs.server("remote:0", &typed(&[("header:Authorization:token", SECRET), ("url:tenant", "acme")])).unwrap();
        let McpServerDef::Remote { transport, url, headers, .. } = &d else { panic!("{d:?}") };
        assert_eq!((transport.as_str(), url.as_str()), ("http", "https://mcp.docs.example.invalid/acme/mcp"));
        assert_eq!(headers.len(), 1, "the optional header was left empty");
        assert_eq!(headers[0].value, format!("Bearer {SECRET}"));
        assert!(headers[0].is_secret() && !d.masked_config().to_string().contains(SECRET));
        // A required value left empty is named, never guessed.
        let e = docs.server("remote:0", &typed(&[("url:tenant", "acme")])).unwrap_err();
        assert_eq!((e.code, e.field.as_deref()), ("mcpInputMissing", Some("token")));
        let e = docs.server("remote:0", &typed(&[("nope", "x")])).unwrap_err();
        assert_eq!(e.code, "mcpInput");
        assert_eq!(docs.server("remote:9", &BTreeMap::new()).unwrap_err().code, "mcpNotInstallable");
        let d = docs.server("remote:1", &BTreeMap::new()).unwrap();
        assert!(d.notes().contains(&"sse"));
        for url in [
            "http://x.invalid/mcp",
            "https://u:p@x.invalid/",
            "javascript:alert(1)",
            "https://x.invalid/\u{202e}",
            "https://",
            "https://x.invalid/a b",
        ] {
            let e = one(json!({ "remotes": [{ "type": "streamable-http", "url": url }] }));
            assert_eq!(e.view.options[0].reason.as_deref(), Some("badUrl"), "{url}");
        }
        // A secret in the URL only where the URL marks it, so it can be masked.
        let key = json!({ "key": { "isSecret": true } });
        for (url, want) in [
            ("https://x.invalid/mcp?api_key={key}", None),
            ("https://x.invalid/{key}/mcp", Some("secretInUrl")),
            ("https://x.invalid/mcp?q={key}", Some("secretInUrl")),
        ] {
            let e = one(json!({ "remotes": [{ "type": "streamable-http", "url": url, "variables": key }] }));
            assert_eq!(e.view.options[0].reason.as_deref(), want, "{url}");
            if want.is_none() {
                let d = e.server("remote:0", &typed(&[("url:key", SECRET)])).unwrap();
                assert!(!format!("{} {:?}", d.masked_config(), d.runs()).contains(SECRET));
            }
        }
        // A variable cannot move the server to plain http or another scheme.
        let e = one(
            json!({ "remotes": [{ "type": "streamable-http", "url": "https://{host}/mcp", "variables": { "host": {} } }] }),
        );
        assert!(e.server("remote:0", &typed(&[("url:host", "x.invalid")])).is_ok());
        assert_eq!(e.server("remote:0", &typed(&[("url:host", "u:p@x.invalid")])).unwrap_err().code, "mcpUrl");
    }

    #[test]
    fn inputs_are_checked_and_never_repeated() {
        let e = one(json!({ "packages": [{ "registryType": "npm", "identifier": "a", "version": "1.0.0",
            "packageArguments": [
                { "type": "named", "name": "--port", "format": "number", "default": 8080 },
                { "type": "named", "name": "--mode", "choices": ["fast", "safe"] },
                { "type": "named", "name": "--verbose" },
                { "type": "positional", "valueHint": "dir", "isRepeated": true, "isRequired": true },
                { "type": "named", "name": "--token", "isSecret": true, "default": "leaked-default" }
            ] }] }));
        let o = &e.view.options[0];
        assert_eq!(o.inputs.len(), 4, "a bare flag asks for nothing: {o:?}");
        let token = o.inputs.iter().find(|i| i.label == "--token").unwrap();
        assert!(token.secret && token.default.is_none(), "a default of a secret is dropped");
        let d = e.server("package:0", &typed(&[("arg:3", "/a\n/b"), ("arg:1", "safe")])).unwrap();
        assert_eq!(words(&d), ["npx", "-y", "a@1.0.0", "--port", "8080", "--mode", "safe", "--verbose", "/a", "/b"]);
        for (id, v) in [("arg:0", "not-a-number"), ("arg:1", "other"), ("arg:0", "1\u{0}")] {
            let err = e.server("package:0", &typed(&[("arg:3", "/a"), (id, v)])).unwrap_err();
            assert_eq!(err.code, "mcpInput");
            assert!(!err.message.contains(v));
        }
        let err = e.server("package:0", &BTreeMap::new()).unwrap_err();
        assert_eq!((err.code, err.field.as_deref()), ("mcpInputMissing", Some("dir")));
        let d = e.server("package:0", &typed(&[("arg:3", "/a"), ("arg:4", SECRET)])).unwrap();
        assert!(!format!("{} {:?}", d.masked_config(), d.runs()).contains(SECRET));
    }

    /// Accept: entries are hostile text, no remote icons.
    #[test]
    fn hostile_entries_are_cleaned_left_out_or_not_installable() {
        let p = fixture();
        assert_eq!(p.next_cursor.as_deref(), Some("page-2"));
        assert!(p.skipped >= 2, "{}", p.skipped);
        let shown = serde_json::to_string(&p.entries.iter().map(|e| &e.view).collect::<Vec<_>>()).unwrap();
        for bad in ["\u{202e}", "\\u001b", "\\u0000", "icons", "<script", "javascript:", "evil.invalid/icon"] {
            assert!(!shown.contains(bad), "{bad}");
        }
        let hostile = find(&p, "io.hostile/trojan");
        assert!(hostile.view.options.iter().all(|o| !o.installable), "{:?}", hostile.view.options);
        assert!(hostile.view.description.as_ref().unwrap().len() <= MAX_DESCRIPTION + 3);
        assert!(hostile.view.website_url.is_none() && hostile.view.repository_url.is_none());
        let gone = find(&p, "io.example/gone");
        assert_eq!((gone.view.status.as_str(), gone.view.options[0].reason.as_deref()), ("deleted", Some("deleted")));
        assert_eq!(find(&p, "io.example/legacy").view.status, "deprecated");
        // Two versions of one server: the latest one only.
        assert_eq!(p.entries.iter().filter(|e| e.view.name == "io.example/weather").count(), 1);
        assert_eq!(find(&p, "io.example/weather").view.version, "1.4.2");
        // Not a v0.1 answer at all.
        for bad in [json!([]), json!({ "servers": 1 }), json!("x"), json!({ "data": [] })] {
            assert_eq!(parse_page(&bad).unwrap_err().code, "registryShape", "{bad}");
        }
        let many: Vec<Value> =
            (0..500).map(|i| json!({ "server": { "name": format!("io.x/s{i}"), "version": "1" } })).collect();
        let p = parse_page(&json!({ "servers": many, "metadata": { "nextCursor": "x".repeat(5_000) } })).unwrap();
        assert_eq!((p.entries.len(), p.skipped, p.next_cursor), (MAX_ENTRIES, 400, None));
    }
}
