# bridge-probe (Phase 0 spike S2)

Throwaway harness for spike **S2 Bridge** (`docs/brief.md` §10.2). It checks whether a generated `--plugin-dir` plugin plus a generated `--settings` file deliver Claude Code's hook, mod, statusline and OpenTelemetry traffic to a loopback server that enforces brief §9.3, without patching or wrapping the CLI. Where the B2 verification (`docs/research/verification-2026-11-22*`) corrects the brief, the B2 correction is what the code follows.

Standalone Cargo project (own empty `[workspace]`), two binaries:

- `bridge-probe`: the harness (server, generator, launcher, selftest).
- `relay`: the exec-form `SessionStart` hook and the statusline command. It forwards its stdin to the server and exits 0. As a hook it prints nothing, because exit-0 stdout on `SessionStart` becomes context Claude reads (hooks.md:837-840, B2 HOOK-64). As the statusline it prints `monolith bridge`, or `monolith bridge (offline)` when the POST fails.

## What one run does

1. It refuses to start claude unless `scripts\clean-env.ps1 -ProfileId <id> -Harness` started it. That script provides `MONOLITH_DEV_CLAUDE_EXE`, `MONOLITH_DEV_CLAUDE_SETTINGS` (the inline guard JSON) and `MONOLITH_DEV_SCRATCH_ROOT`. The harness also checks the following and refuses otherwise:
   - `CLAUDE_CONFIG_DIR` is under `%LOCALAPPDATA%\Monolith-dev\profiles\`;
   - `TERM_PROGRAM=Monolith`;
   - no parent-session marker, `ANTHROPIC_*`, `OTEL_*` or `CLAUDE_CODE_USE_*` variable is set (only names are reported);
   - the scratch path contains no junctions.
2. It generates two 256-bit tokens from the OS CSPRNG (64 hex characters each):
   - the bridge token, for hooks, the relay and the mod;
   - an OTLP token, for `/v1/*` only.

   Tokens have no `Display`, and their `Debug` output is redacted. They live only in memory and in the child environment.
3. It starts an axum server on `127.0.0.1:0`. Every route is POST only: `/hooks/{event}`, `/relay/{kind}`, `/mod/batch`, `/v1/metrics`, `/v1/logs`. The §9.3 checks, in order:
   - the request has no query string;
   - there is exactly one `Host`, equal to `127.0.0.1:<port>` or `localhost:<port>`;
   - there is no `Origin` header (any value is rejected, and the value is recorded);
   - the route is known;
   - the bearer token matches, compared in constant time with `subtle`, using the token of that route's role.

   Any of these failures gets a 404 with an empty body. There is no 405 and there are no CORS headers. After authentication the server requires:
   - Content-Type `application/json` (optionally `; charset=utf-8`), or exactly `application/x-protobuf` for OTLP; otherwise 415;
   - Content-Encoding identity; otherwise 415;
   - a body within the cap (32 MiB for JSON, 8 MiB for the mod batch, 16 MiB for OTLP); otherwise 413.
4. It creates a new scratch folder, `%LOCALAPPDATA%\Monolith-dev\scratch\MONOLITH-CANARY-<n>`. It runs `claude --version` there, which makes no model call, to name the fixture folder.
5. It writes the runtime folder `%LOCALAPPDATA%\Monolith-dev\runtime\s2-<random>\` (none of these files contains a token, and this is checked before launch):

   | File | Contents |
   |---|---|
   | `bin\relay.exe` | Copy of the relay. |
   | `plugin\.claude-plugin\plugin.json` | `name: monolith-bridge-spike`, version, description, author. No `userConfig`. |
   | `plugin\hooks\hooks.json` | One HTTP hook per event (see below), the exec-form `SessionStart` hook and `"modules": ["./register.js"]`. |
   | `plugin\hooks\register.js` | The fixed mod template `mod/register.js`, embedded in the binary. The `modules` path resolves relative to `hooks.json` (B2 HOOK-57). |
   | `settings.json` | The harness's keys merged into the dev guard. The guard's keys are never dropped, and the guard wins on a conflicting scalar. |

   - **HTTP hooks** cover `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `PostToolBatch`, `PermissionRequest`, `PermissionDenied`, `MessageDisplay`, `Notification`, `Stop`, `StopFailure`, `SubagentStart`, `SubagentStop`, `SessionEnd`, `PreCompact`, `PostCompact`, `TaskCreated` and `TaskCompleted`:
     - each URL is `http://127.0.0.1:<port>/hooks/<Event>`;
     - `"headers": {"Authorization": "Bearer $MONOLITH_BRIDGE_TOKEN"}` and `"allowedEnvVars": ["MONOLITH_BRIDGE_TOKEN"]`;
     - timeouts: 1 s for `MessageDisplay` and `SessionEnd`, 30 s for `PermissionRequest` (hold + 30 s in TUI mode), 5 s for the rest;
     - no matcher and no `onFailure`.
   - **`SessionStart`** is an exec-form command hook: `{"type":"command","command":"<abs>\\bin\\relay.exe","args":["hook","SessionStart"],"timeout":5}`. Exec form is documented: with `args`, the command is spawned with no shell (hooks.md:460-466). On Windows it must be a real `.exe`, and an absolute path with spaces is fine (hooks.md:470, 499).
   - **`settings.json`** adds:
     - `statusLine` = `<relay path with forward slashes> statusline`;
     - `"disableAllHooks": false`;
     - `"preferredNotifChannel": "terminal_bell"`;
     - `"enabledPlugins": {"monolith-bridge-spike@inline": true}`;
     - `allowedHttpHookUrls: ["http://127.0.0.1:<port>/hooks/*"]` and `httpHookAllowedEnvVars: ["MONOLITH_BRIDGE_TOKEN"]` (only with `--hook-allowlist`; off by default because a list, once any source defines one, also restricts the user's own HTTP hooks, B2 HOOK-50);
     - an `env` block with the OTEL settings of brief §A.6, extended per B2 OTEL-18/24/49/50. It holds the exporters, protocol and endpoints (generic and per signal), `OTEL_TRACES_EXPORTER=none`, compression `none` and the intervals 10000/2000. It sets the include flags to entrypoint `true`, session id `true`, account UUID `false`, resource attributes `false` and repository `false`, plus `OTEL_RESOURCE_INCLUDE_HOST=0` and `OTEL_LOG_MANAGED_SETTINGS=1`. The six content flags (`OTEL_LOG_USER_PROMPTS`, `..._ASSISTANT_RESPONSES`, `..._TOOL_DETAILS`, `..._TOOL_CONTENT`, `..._RAW_API_BODIES`, `ENABLE_BETA_TRACING_DETAILED`) are all `"0"`.
6. It starts claude by absolute path. The cwd is the canary folder. The environment is the harness's own clean environment, minus the `MONOLITH_DEV_*` inputs, plus:
   - `MONOLITH_BRIDGE_TOKEN` and `MONOLITH_BRIDGE_PORT`;
   - `OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer <otlp token>`;
   - `CLAUDE_CODE_PLUGIN_DIR_WATCH=0` (B2 MOD-70: no hot reload of the fixed template).
   - `run`: `-p "<prompt with the canary>" --model haiku --max-turns 3 --max-budget-usd 0.25 --permission-mode default --plugin-dir <dir> --settings <file> --output-format stream-json --verbose`, with stdin set to null.
   - `tui`: `--model haiku --plugin-dir <dir> --settings <file>` on the same console as the harness.
7. PermissionRequest policy:
   - In `run` mode only, which brief §10.1 allows in a spike harness: the first request gets allow, the second gets deny (with `message` and `interrupt: false`), and later ones an empty 2xx. The allow answer is `{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}`, with no `updatedInput` and no `updatedPermissions`.
   - In `tui` mode the harness never decides. With `--hold-permission <s>` it keeps the request open that long so you can see what the TUI shows meanwhile, then answers with an empty 2xx. In the TUI an empty 2xx means "answer in terminal".
   - Every other event gets an empty 200 at once. No `displayContent`, `additionalContext`, `systemMessage` or `terminalSequence` is ever returned.
8. After claude exits, the harness waits 1.5 s for late mod or OTLP flushes, stops the server and prints a summary. The summary lists:
   - routes with their count, maximum and total bytes, and first and last arrival time;
   - hook events, plus the events that were not seen;
   - Notification types;
   - header names and values per route (never `Authorization`);
   - rejections by reason, recorded Origin values and Host anomalies;
   - `session_id` per source (HTTP hooks, relay, statusline, OTLP) and whether they agree;
   - permission decisions;
   - mod batches (load instances, sequence gaps, events, `turn.step` results with usage, `session.usage()`);
   - OTLP data: `app.entrypoint`, `terminal.type`, `service.version`, identity keys present (count only), metric and log event names;
   - the stream-json `system/init` and `result` fields;
   - whether the evidence shows that the `--settings` env applied (OTLP arriving is the only proof, because a `-p` run silently ignores an invalid settings file: B2 CLI-H3).

### Fixtures

Each run writes to `fixtures\raw\claude\<version>\s2-<random>\` (git-ignored). Files are named `<n>-<route>.json`, for example `0003-hooks-PreToolUse.json`, `0007-relay-SessionStart.json` or `0012-mod-batch.json`. The folder also holds `claude-stdout.jsonl` (stream-json), `claude-stderr.txt` and `summary.txt`.

- **Hook, relay and mod bodies** are saved raw. They contain paths with the user name, so scrub them with `crates/scrub-fixtures` before anything is committed.
- **OTLP bodies are not saved raw**, because every record carries `user.email`, `user.account_uuid`, `organization.id` and similar values (monitoring-usage.md:621-638), and brief §A.6 forbids storing those. The harness stores `<n>-v1-metrics-digest.json` and `<n>-v1-logs-digest.json` instead:
  - allowlisted keys (B2 OTEL-49) keep their values;
  - identity keys become `<present>`;
  - every other key becomes `<dropped>`.
- **Leak check:** every write is checked for both tokens first. A body that contains a token is not saved and is reported as an anomaly.

### The mod (`mod/register.js`)

The mod is observe-only, and every API name in it is checked against the cached mods docs, with the lines cited in the comments.

- **Hooks** (each returns `next(e)` or `yield* next(e)` unchanged): `session.start` (reads `MONOLITH_BRIDGE_PORT` and `MONOLITH_BRIDGE_TOKEN` with `$.env.get` and starts a 500 ms `$.clock.every` flush timer), `turn.start`, `turn.step` (an async generator, recording `result.usage`), `turn.complete`, `session.append`, `session.measure`, `session.stop` and `session.end` (starts a final flush without awaiting it).
- **Never hooked:**
  - the gating events `tool.call`, `tool.run`, `tool.check`, `prompt.submit` and `agent.spawn`, because mod hooks fail closed since 2.1.299 (B2 CLM-13);
  - `http.fetch` and any other API-call event, because it would receive model requests (B2 MOD-63);
  - wildcards and `classic.*`.
- **Calls:** only `$.env.get`, `$.clock.every`, `$.http.fetch` (POST to `http://127.0.0.1:<port>/mod/batch` with the bearer header) and `$.session.usage()`, which is sampled from the timer after a turn completes.
- **Payloads:** recorded as shapes, meaning field names, numbers, booleans, strings of up to 120 characters, and the length of longer strings. The mod never awaits the bridge inside a hook.
- **Checks:** `generate::lint_mod`, run by the selftest and the unit tests, rejects any other event, call or env name. `node spikes/bridge-probe/mod/smoke.mjs` runs the template against a fake `$` and passes today. That fake checks pass-through identity, generator forwarding and that no other API is touched.

## Build and selftest (no claude)

```powershell
cd spikes\bridge-probe
cargo build --release
cargo clippy --release --all-targets -- -D warnings
cargo test --release
target\release\bridge-probe.exe selftest            # --verbose prints the recorder summary, --keep keeps the temp folder
node mod\smoke.mjs
```

`selftest` runs 68 checks against a server it starts itself and against the real `relay.exe`. It writes only under `%TEMP%\monolith-s2-selftest-<random>\` and removes that folder when every check passes. If `MONOLITH_DEV_CLAUDE_SETTINGS` is set it merges into that guard; otherwise it uses a copy of the clean-env guard shape. It covers:
- rejections: no token, wrong token, empty bearer, non-bearer scheme, wrong Host, Host without a port, Origin (including `null`), GET, a CORS preflight, an unknown path, a query string, wrong or missing Content-Type, a declared and a chunked oversized body, gzip, and a token used on the wrong role;
- valid traffic: hook, MessageDisplay, the PermissionRequest allow → deny → empty sequence, mod batch, and OTLP metrics and logs with identity attributes;
- relay behaviour: stdout and exit code with good and bad tokens, with the server down and with no environment;
- generated files: hooks.json, plugin.json and settings.json against all the rules above, the mod lint, and no token in any generated file, fixture or the summary.

## Real runs (after U1)

Prerequisites: an at-gate CLI and a signed-in dev profile (`scripts\login-profile.ps1 spike-a`, run by the user). Run from the repository root:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\clean-env.ps1 -ProfileId spike-a -Harness -- spikes\bridge-probe\target\release\bridge-probe.exe run
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\clean-env.ps1 -ProfileId spike-a -Harness -- spikes\bridge-probe\target\release\bridge-probe.exe run --hook-allowlist
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\clean-env.ps1 -ProfileId spike-a -Harness -- spikes\bridge-probe\target\release\bridge-probe.exe run --scenario subagent
# U2, typed by the user in their own terminal:
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\clean-env.ps1 -ProfileId spike-a -Harness -- spikes\bridge-probe\target\release\bridge-probe.exe tui --hold-permission 20
```

Log every run in `docs/research/spikes.md` (brief §10.1).

**Model turns per run.**

| Mode | Model turns | Notes |
|---|---|---|
| `run` (scenario `write`) | at most 3 agentic turns, normally 3 model requests | `--max-turns 3`, `--max-budget-usd 0.25`, haiku. The intended path is two parallel Writes, then the Read, then the final answer. If haiku serialises the Writes, the third turn is the Read and the run ends with `error_max_turns`; the output is still a valid capture. |
| `run --scenario subagent` | about 2 main-loop turns plus the Explore subagent's own requests (1-3), roughly 3-5 requests | Whether subagent requests count toward `--max-turns` for Agent-tool subagents is not documented. |
| `claude --version` | 0 | Before every launch. |
| `tui` | as many as the user types | |

The three `run` commands above cost about 10 requests, within the STATUS estimate of 6-10 turns for S2 plus a margin.

## Deviations from the instructions and the brief

- One plugin, as instructed. B2 MOD-61 recommends two `--plugin-dir` plugins (hooks-only and mod-only), so that a policy mod refusing the module does not also drop the HTTP hooks. That split is a product decision, and the spike can test it later by generating a second plugin.
- Fixtures go into a per-run subfolder `s2-<random>\` under `fixtures\raw\claude\<version>\`, so runs do not mix. OTLP is stored only as the filtered digest, never raw (see above).
- The JSON Content-Type check accepts `application/json; charset=utf-8`. Whether the CLI appends a charset is undocumented (B2 HOOK-51), and an exact-match rejection would drop events silently. The exact value seen is recorded in the summary.
- Extra pins beyond the brief, all from B2:
  - `CLAUDE_CODE_PLUGIN_DIR_WATCH=0` (MOD-70);
  - `OTEL_TRACES_EXPORTER=none`, per-signal endpoints and protocols, the include flags, `OTEL_RESOURCE_INCLUDE_HOST=0` and `ENABLE_BETA_TRACING_DETAILED=0` (OTEL-18/24/49/50);
  - `OTEL_EXPORTER_OTLP_COMPRESSION=none` (OTEL-27). This is the standard OTel SDK variable; Claude Code's pages mention the compression variables but not this name.
- The OTLP bearer token is separate from the bridge token, and it is passed only through the process environment (`OTEL_EXPORTER_OTLP_HEADERS`, monitoring-usage.md:119). It is never written to the settings file. Brief §9.3 allows the process environment, so no file is needed. The separate token is defense in depth: Claude Code strips `OTEL_*` from every subprocess (monitoring-usage.md:71), so the Bash tool and hooks never see the OTLP token, whereas `MONOLITH_BRIDGE_TOKEN` reaches every subprocess (hooks need it for header interpolation, and the relay inherits it). The trade-off comes from B2 OTEL-18: a settings-file `env` beats the process environment, so if the profile's user settings set `OTEL_EXPORTER_OTLP_HEADERS`, that value replaces the token and OTLP arrives unauthenticated, getting 404s. A user `otelHeadersHelper` adds headers of its own. Dev profiles have neither.
- The runtime folder gets no protected DACL (brief §9.4) and no hashing (B2 MOD-70) in this spike.

## Questions the docs do not settle (the runs record the answers)

1. **Request headers.** Does the CLI send `Origin`, and which `User-Agent`, `x-*` headers and charset (B2 HOOK-51, HOOK-52)? The summary lists header names and values per route.
2. **Allowlist merging.** Do `--settings` entries in `allowedHttpHookUrls` and `httpHookAllowedEnvVars` count toward the merged lists (B2 HOOK-50, SET-49)? Compare `run` with `run --hook-allowlist`. An `empty-bearer` rejection count means the token was not interpolated.
3. **`$.http.fetch` to loopback.** Does `$.http.fetch` accept `http://127.0.0.1:<port>` (B2 MOD-37)? Zero mod batches together with a rising `failures` count in later batches would say no.
4. **Loader edge cases.** These are undocumented, and the template is written to work either way where possible:
   - whether `$.env.get` returns a value or a promise (the template awaits it, which works either way);
   - whether `Date` exists in the hooks-module runtime (guarded with `try`);
   - whether the static analyser accepts a `$.clock.every` callback that closes over `$` and passes it to top-level functions. The docs show a closure using `$` (plugins__mods__api.md:197-206) and allow passing `$` to top-level functions (plugins__mods__create.md:305). After U1, run `claude plugin validate --json` on `runtime\s2-*\plugin` through clean-env.
5. **Mod payload shapes.** The payloads of `session.measure`, `session.stop` and `session.append`, and the fields of the `turn.step` result, are not documented (B2 MOD-77). They are recorded as shapes.
6. **PermissionRequest in `-p`.** Does a `-p` run in Manual mode raise PermissionRequest for each Write, and does haiku issue the two Writes in parallel? headless.md:324 says a hook can approve in Manual mode.
7. **An empty answer in `-p`.** In `-p` an empty 2xx is not "the terminal answers". hooks.md:2164 says that in sessions that can't show a prompt, "if no hook returns a decision, it denies the tool call". So the third and later requests in `run` mode are denied by the CLI itself.
8. **Late delivery.** Do OTLP exports and the `SessionEnd` HTTP hook arrive before a `-p` process exits? The SessionEnd budget is 1.5 s and the default shutdown flush is 2 s (B2 OTEL-26).
9. **Env precedence.** Does `OTEL_EXPORTER_OTLP_HEADERS` from the process environment combine with endpoints from the settings env? Precedence is per variable according to B2 OTEL-18, but no page states it outright.
10. **Startup records.** Does stream-json `system/init` list the `@inline` plugin? Do the OTEL events `plugin_loaded` and `hook_registered` fire for it (B2 OTEL-45)?
11. **Values to learn.** Which `app.entrypoint` does `-p` report, and which `terminal.type` does `TERM_PROGRAM=Monolith` produce (B2 OTEL-59, OTEL-60)?
12. **Events a short run cannot trigger.** `TaskCreated` and `TaskCompleted` need the Task tools, which are off by default on newer models (B2 HOOK-89). `StopFailure` needs an API error. `PreCompact` and `PostCompact` need compaction. `Notification` `permission_prompt` needs the TUI and about 6 s of idle time (hooks.md:2167). `PermissionDenied` fires only on auto-mode denials (B2 HOOK-76).
13. **Statusline paths with spaces.** If the relay path contains spaces, the statusline would need the 8.3 short path (brief A.5 [verify]). The harness refuses such a path instead.
14. **Proxy variables.** Do proxy variables in the user's environment proxy loopback hooks or OTLP (B2 HOOK-55, OTEL-22)? The harness neither sets nor removes them. To test this, run once with `HTTPS_PROXY` set to a dead port. `clean-env.ps1` does not allowlist it, so that needs a deliberate one-off change.
15. **The TUI with an open hook.** What does the TUI show while a PermissionRequest hook is held open, and what happens to the request when the user answers in the terminal (B2 HOOK-98)? `tui --hold-permission 20` at U2 answers this.

## Doc facts that differ from the instructions

- **Allowlists in `--settings`.** The instructions say to write `allowedHttpHookUrls` and `httpHookAllowedEnvVars` into `--settings`. B2 (`verification-2026-11-22/hooks.md`, HOOK-50) recommends never defining either key in `--settings` when no other source defines it. Once either list is defined, every other HTTP hook of the user must match it: settings-reference.md:3594 says "Claude Code runs a covered hook only if its URL matches a pattern in the list merged across settings files", and settings-reference.md:3751 says the same for the env-var list. B2 SET-49 suggests adding the entries only to counter a repository list. The harness writes them by default, as instructed, and `--no-hook-allowlist` leaves them out.
- **One plugin or two.** The instructions describe one plugin. B2 MOD-61 (`verification-2026-11-22/mods.md`) recommends two, citing plugins__mods__admin.md:438,477 and plugins__mods__reference.md:195.
- **Empty answers in `-p`.** The instructions treat an empty 2xx as "no decision". hooks.md:2164 makes it a CLI deny in sessions that can't prompt (see question 7).
- **Raw fixtures.** The instructions say to save every request body to `fixtures\raw`. For OTLP that would store identity values, which brief §A.6 bullet 6 forbids, so OTLP is stored only as a digest.
- Exec-form `SessionStart` with `args` is documented, so no fallback was needed (hooks.md:449-466, 1289).
