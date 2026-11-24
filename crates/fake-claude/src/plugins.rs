//! The plugin installs the fake reports (W3-02b): `claude plugin list --json` prints them
//! (`commands.rs`) and a structured chat loads them as its `enabledPlugins` say
//! (`chat/extensions.rs`). Without `FAKE_CLAUDE_EXTENSIONS=rich` there are none; with it,
//! four under `<config>\plugins\cache\<market>\<name>\<version>`: `issue-kit` (with an MCP
//! server whose env holds a fake secret), `ship`, `lint-kit` (installed but off in the
//! user's settings) and `broken-kit` (a project install whose hooks file fails to load).
//! Nothing is read from or written to those paths.

use std::path::{Path, PathBuf};

use serde_json::{Value, json};

/// The env value of `issue-kit`'s MCP server in `plugin list --json`: a fake secret the
/// host must never keep or log (the fake's log never has it either).
pub const PLUGIN_SECRET: &str = "fake-plugin-secret-7f3a";

/// The load error of `broken-kit` (`plugin list` `errors`, init `plugin_errors`).
pub const BROKEN_HOOKS: &str = "hooks/hooks.json: Unexpected token } in JSON at position 41";

/// One installed plugin.
#[derive(Debug, PartialEq, Eq)]
pub struct Install {
    /// `<name>@<market>`, the key of `enabledPlugins`.
    pub id: &'static str,
    pub name: &'static str,
    pub version: &'static str,
    /// `user` or `project` (a project install carries `projectPath`).
    pub scope: &'static str,
    /// On in the user's settings (what applies without an `enabledPlugins` entry).
    pub enabled: bool,
    /// Its load errors: a plugin with any never loads.
    pub errors: &'static [&'static str],
}

/// `FAKE_CLAUDE_EXTENSIONS=rich`: the four installs, in `plugin list` order.
pub const RICH: &[Install] = &[
    Install { id: "issue-kit@market", name: "issue-kit", version: "1.2.0", scope: "user", enabled: true, errors: &[] },
    Install { id: "ship@market", name: "ship", version: "0.9.0", scope: "user", enabled: true, errors: &[] },
    Install { id: "lint-kit@market", name: "lint-kit", version: "2.0.1", scope: "user", enabled: false, errors: &[] },
    Install {
        id: "broken-kit@market",
        name: "broken-kit",
        version: "0.3.0",
        scope: "project",
        enabled: true,
        errors: &[BROKEN_HOOKS],
    },
];

/// The installs: the rich four, or none.
pub fn installs(rich: bool) -> &'static [Install] {
    if rich { RICH } else { &[] }
}

impl Install {
    /// The marketplace part of the id.
    pub fn market(&self) -> &'static str {
        self.id.rsplit_once('@').map_or("", |(_, m)| m)
    }

    /// `<config>\plugins\cache\<market>\<name>\<version>`.
    pub fn path(&self, config: &Path) -> PathBuf {
        config.join("plugins").join("cache").join(self.market()).join(self.name).join(self.version)
    }

    /// One row of `plugin list --json`.
    // shape: the keys follow the task's contract for W3-02b (`id`, `version`, `scope`,
    // `enabled`, `installPath`, `projectPath` for project installs, `mcpServers`, `errors`);
    // 2.1.330's own output is unrecorded (V2).
    fn json(&self, config: &Path, cwd: &Path) -> Value {
        let mut row = json!({
            "id": self.id,
            "version": self.version,
            "scope": self.scope,
            "enabled": self.enabled,
            "installPath": self.path(config).to_string_lossy(),
        });
        if self.scope == "project" {
            row["projectPath"] = json!(cwd.to_string_lossy());
        }
        if self.name == "issue-kit" {
            row["mcpServers"] = json!({
                "tracker": { "command": "npx", "args": ["-y", "issue-kit-mcp"], "env": { "ISSUE_KIT_TOKEN": PLUGIN_SECRET } }
            });
        }
        if !self.errors.is_empty() {
            row["errors"] = json!(self.errors);
        }
        row
    }
}

/// `plugin list --json`: the array of `installs`.
pub fn list_json(installs: &[Install], config: &Path, cwd: &Path) -> Value {
    Value::Array(installs.iter().map(|i| i.json(config, cwd)).collect())
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use std::path::Path;

    use serde_json::json;

    use super::{PLUGIN_SECRET, RICH, installs, list_json};

    #[test]
    fn rich_lists_four_installs_and_plain_none() {
        let config = Path::new(r"C:\cfg");
        let cwd = Path::new(r"C:\proj");
        assert_eq!(list_json(installs(false), config, cwd), json!([]));
        let list = list_json(installs(true), config, cwd);
        let rows = list.as_array().unwrap();
        let ids: Vec<&str> = rows.iter().map(|r| r["id"].as_str().unwrap()).collect();
        assert_eq!(ids, ["issue-kit@market", "ship@market", "lint-kit@market", "broken-kit@market"]);
        let market = config.join("plugins").join("cache").join("market");
        assert_eq!(
            rows[0],
            json!({
                "id": "issue-kit@market", "version": "1.2.0", "scope": "user", "enabled": true,
                "installPath": market.join("issue-kit").join("1.2.0").to_string_lossy(),
                "mcpServers": { "tracker": { "command": "npx", "args": ["-y", "issue-kit-mcp"], "env": { "ISSUE_KIT_TOKEN": "fake-plugin-secret-7f3a" } } }
            })
        );
        assert_eq!(
            rows[1],
            json!({ "id": "ship@market", "version": "0.9.0", "scope": "user", "enabled": true,
                    "installPath": market.join("ship").join("0.9.0").to_string_lossy() })
        );
        assert_eq!(rows[2]["enabled"], false, "lint-kit is off in the user's settings");
        assert_eq!(rows[2]["installPath"], json!(market.join("lint-kit").join("2.0.1").to_string_lossy()));
        assert_eq!(
            rows[3],
            json!({ "id": "broken-kit@market", "version": "0.3.0", "scope": "project", "enabled": true,
                    "installPath": market.join("broken-kit").join("0.3.0").to_string_lossy(),
                    "projectPath": cwd.to_string_lossy(),
                    "errors": ["hooks/hooks.json: Unexpected token } in JSON at position 41"] })
        );
        assert!(list.to_string().contains(PLUGIN_SECRET));
        assert!(RICH.iter().all(|i| i.market() == "market" && i.id == format!("{}@market", i.name)));
    }
}
