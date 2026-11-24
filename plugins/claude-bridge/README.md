# claude-bridge plugin template

This folder holds the source of the bridge plugin. Monolith generates one copy per Claude Code session (brief §A.1, §A.4, hard constraint 9). `monolith-adapter-claude` embeds two files from here at build time and writes them byte for byte into `<MONOLITH_HOME>\runtime\<session>\plugin\`:

| File | Role |
|---|---|
| `.claude-plugin/plugin.json` | Manifest: name `monolith-bridge`, version, description and author. It has no `userConfig`, because sensitive answers would land in `.credentials.json`. |
| `hooks/register.js` | The fixed observe-only mod. The `modules` path in `hooks/hooks.json` resolves relative to that file, so the mod lives next to it (B2 HOOK-57). |
| `hooks/hooks.json` | A modules-only stand-in, so `claude plugin validate --strict` (run by `scripts/check.ps1`) can check this folder. The per-session copy is generated with the HTTP hooks, the exec-form `SessionStart` relay and the same `"modules": ["./register.js"]`. |
| `register.test.mjs` | Node test with a fake mods API. It is not part of the generated plugin. |

## Mod rules

The mod observes only.

- **Hooks.** It hooks only `session.start`, `turn.start`, `turn.step`, `turn.complete`, `session.append`, `session.measure`, `session.stop` and `session.end`. Every hook passes the same event to `next` and returns its result unchanged.
- **Never hooked:**
  - the gating events `tool.call`, `tool.run`, `tool.check`, `prompt.submit` and `agent.spawn`, because mod hooks on blockable events fail closed (B2 CLM-13);
  - `http.fetch`, which would see Claude Code's own model requests (B2 MOD-63);
  - wildcards.
- **API calls.** It calls only `$.env.get` for literal `MONOLITH_*` names, `$.clock.every`, `$.http.fetch` to `127.0.0.1`, and the read-only `$.session.usage()`.
- **Sending.** It never awaits the bridge inside a hook. Events are buffered and flushed by a timer started in `session.start`, and a failed POST is counted, never retried.
- **Payloads.** It records payload shapes (field names, numbers, booleans, short strings, string lengths), not prompt or answer text.

`monolith-adapter-claude` (`plugin::lint_mod`) and `register.test.mjs` both check these rules.

## Test

```powershell
node --test plugins/claude-bridge/register.test.mjs
```
