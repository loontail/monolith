# claude-bridge plugin template

This folder holds the source of the bridge plugin. Monolith generates one copy per Claude Code chat process (brief §A.1, hard constraint 9) into `<MONOLITH_HOME>\runtime\<session>\plugin\`:

| File | Role |
|---|---|
| `.claude-plugin/plugin.json` | Manifest: name `monolith-bridge`, version, description and author, embedded at build time and written byte for byte. It has no `userConfig`, because sensitive answers would land in `.credentials.json`. |
| `hooks/hooks.json` | A stand-in, so `claude plugin validate --strict` (run by `scripts/check.ps1`) can check this folder. The per-session copy is generated (`plugin::hooks_json`) and names the bridge's port. |

The plugin registers one hook: `Elicitation` over HTTP, with the session's bearer token from the CLI's own environment (`$MONOLITH_BRIDGE_TOKEN`; no file ever holds it). Its request stays open until the user decides on the card. Everything else a chat needs comes on its own stream, and permissions are answered by the stdio permission host, so no other hook, no module and no statusline is registered (ADR 0008, "one approval route per session").

Without the hook route (a managed `allowManagedHooksOnly` or `disableAllHooks`, or `AdapterConfig::elicitation_hook` off) a chat loads no plugin at all.
