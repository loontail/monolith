## OpenTelemetry monitoring

B2 checked 71 claims in this area (OTEL-01 to OTEL-64 and GAP-OTEL-01 to GAP-OTEL-07). Of these, 25 were confirmed, 10 partially confirmed, 30 were new facts, 2 were not found, 4 need a spike, and none were contradicted. The §A.6 mechanics hold: every variable, default, endpoint path and event the brief names exists as described. The weak points are precedence and scope. A settings-file `env` beats the process env, so a profile's user settings can turn content capture on or send exports elsewhere. The managed gate misses several telemetry keys, server-managed delivery to Team/Enterprise sign-ins, and the apps gateway. Appendix B misses telemetry variables that have no stripped prefix. The identity deny-list is incomplete. §5.3, §8.5 and §8.6 also expect more from OTEL than the docs provide.

### Deltas

#### §A.6 bullet 1, §A.10 and login terminals: managed telemetry

- **[high] §A.6 bullet 1; §A.10 managed env** (OTEL-03, OTEL-01)
  - **Current fact:** the gate "neither `CLAUDE_CODE_ENABLE_TELEMETRY` nor any `OTEL_*`" misses keys that also decide where telemetry goes.
    - The admin telemetry unit includes `ENABLE_BETA_TRACING_DETAILED` and `BETA_TRACING_ENDPOINT`. When that pair is active, logs and traces go to `BETA_TRACING_ENDPOINT` instead of through the exporters, so Dardanus's receiver loses the event stream. Interactive sessions also need the org to be allowlisted.
    - A source that delivers the top-level key `otelHeadersHelper` also claims the unit. No page says the helper removes Dardanus's endpoint, so the org's helper headers would probably reach Dardanus's receiver (an inference). How they combine with Dardanus's `Authorization` header is undocumented.
    - `CLAUDE_CODE_ENHANCED_TELEMETRY_BETA` and `ENABLE_ENHANCED_TELEMETRY_BETA` belong in the list only as a conservative choice; the docs don't require it.
    - Managed `OTEL_EXPORTER_OTLP_HEADERS`, `_CLIENT_KEY` or `_CLIENT_CERTIFICATE` alone remove every developer endpoint, generic or per-signal, even when managed settings set no endpoint (OTEL-01).
    - A Claude apps gateway sign-in with OTLP/HTTP export ignores any locally configured endpoint, whether or not the gateway pushed telemetry variables.
  - **Change:** gate OTEL on this condition: no admin-controlled managed source sets, in `env`, `CLAUDE_CODE_ENABLE_TELEMETRY`, any `OTEL_*`, the beta tracing pair or the enhanced-telemetry pair, and none sets the top-level key `otelHeadersHelper`. The sources are the machine file or `managed-settings.d`, MDM, server-managed settings and a gateway's `/managed/settings`. The profile must also not be signed in through a gateway.
    - Keep the existing parenthetical and add notes on the beta pair, the helper and the gateway.
    - Name the same key set in the §A.10 managed-env row.
    - The `CLAUDE_CODE_OTEL_*` tuning variables choose no destination and need no coverage.
  - **Evidence:** `pages/monitoring-usage.md:75,79,80,81,96,202,206,367,408`, `pages/server-managed-settings.md:199`, `pages/env-vars.md:189`, `pages/settings-reference.md:5410`, `pages/claude-apps-gateway-config.md:1567,1583`.
- **[high] §A.6 bullet 1; §A.10; Appendix B login terminals; §5 sign-in** (OTEL-04, OTEL-20)
  - **Current fact, three gaps:**
    - **Header leak.** A managed `OTEL_EXPORTER_OTLP_ENDPOINT` removes only developer per-signal endpoints. No documented rule removes Dardanus's generic `OTEL_EXPORTER_OTLP_HEADERS` in that case; the "endpoint never pairs with credentials from another source" rule covers admin sources only. So Dardanus's bearer token, selectors, `OTEL_LOG_MANAGED_SETTINGS` and `OTEL_METRICS_INCLUDE_ENTRYPOINT` may reach the organization's collector. This is an inference and needs a spike.
    - **Invisible before launch.** Server-managed settings need a Team/Enterprise plan. They reach only Team/Enterprise OAuth logins, `CLAUDE_CODE_OAUTH_TOKEN`, a direct API key or a `user_oauth` profile, not Pro/Max. Dardanus cannot read them before launch:
      - `remote-settings.json` is on the brief's own skip list.
      - `claude doctor` names only where the policy loaded from or why it failed.
      - `managed_settings_resolved` reaches Dardanus only while Dardanus's own exporter is active.
    - **Timing.** Settings are fetched at startup and polled hourly, and OTel exporter changes apply only at the next launch. The exception, since 2.1.304 (below the 2.1.327 gate): after a startup sign-in (first run or after `/logout`), server-managed OTel applies in the same process. That sign-in waits up to 5 s for the fetch. So a profile signed in inside a Dardanus TUI can change destination without a relaunch. A delivered endpoint always needs the approval dialog in interactive sessions.
  - **Change:**
    - Keep OTEL off by default for Team/Enterprise profiles and for profiles whose account type is unknown. Turn it on only through an explicit per-profile opt-in that says the org's own telemetry config wins.
    - Never set OTEL variables in login terminals.
    - Re-evaluate before every spawn. Treat a `managed_settings_resolved` event as "no OTEL from the next launch" when it has `trigger=change`, `sources` containing `remote`, or `OTEL_*`/`CLAUDE_CODE_ENABLE_TELEMETRY` env names.
    - After a sign-in, run the managed check again and treat stopped exports as a possible destination change: offer a user-initiated relaunch, or turn OTEL off for that profile. Do not depend on `claude_code.auth`.
    - For Pro/Max profiles, the managed picture is HKLM, `C:\Program Files\ClaudeCode\managed-settings.json` plus `managed-settings.d\`, and HKCU `SOFTWARE\Policies\ClaudeCode`. A configured `policyHelper` makes the profile unknown.
  - **Evidence:** `pages/monitoring-usage.md:77,79,80,1206,1590`, `pages/server-managed-settings.md:21,198,199,217,232,270,379,397,399`, `external/changelog-2.1.300-2.1.330.md:2386,2410`, `pages/managed-settings.md:107,231,447`, `brief-2026-11-22.md:91`, `pages/env-vars.md:75`.
- **[high] §A.6 bullet 2 (`OTEL_LOG_MANAGED_SETTINGS`); §A.10** (OTEL-17, OTEL-16)
  - **Current fact:** `claude_code.managed_settings_resolved` (v2.1.274+) is sent whenever the logs exporter is on, with or without the variable.
    - By default it carries the managed sources and the policy-helper state.
    - `OTEL_LOG_MANAGED_SETTINGS=1` only adds `managed_settings.settings` and `managed_settings.resolved_sha256`. The variable works from the launch env, user settings, `--settings` or managed settings, not from project or local settings.
    - The settings are not names only. Booleans, numbers, fixed-option strings and map entry names (such as `env` variable names) are sent as-is. Every other string is `[REDACTED]`. Lists keep their length. Undeclared keys are left out.
    - The value is cut at 8 KB; the cut value is invalid JSON and `settings_truncated` marks the cut. The settings attribute is absent on `refused` events.
    - `helper.path` is sent whenever a helper is selected, with or without the opt-in. The digest can be brute-forced for a short policy.
  - **Change:** replace "store key names only, never values" with these rules:
    - Parse tolerantly. When the value is truncated, treat the result as partial and use the other §A.10 sources.
    - Evaluate the boolean and fixed-option §A.10 keys in memory only: `disableAllHooks`, `allowManagedHooksOnly`, `disableSideloadFlags`, `disableAutoMode`, `permissions.disableBypassPermissionsMode`, `strictPluginOnlyCustomization`.
    - Persist only key names and the derived degrade flags. Never persist redacted placeholders, the digest or the helper path.
    - The event cannot decide the `allowedHttpHookUrls` loopback row or the `httpHookAllowedEnvVars` row: URLs are redacted, and env-var-name entries are likely redacted too. Take those rows from other §A.10 sources.
    - Newer keys the schema doesn't declare never appear.
  - **Evidence:** `pages/monitoring-usage.md:128,1548,1550,1552,1583-1591,1597,1598`, `external/changelog-2.1.260-2.1.299.md:2028`, `pages/settings-reference.md:1242,3597,3647,3754,4165`.
- **[medium] §A.10 startup screens** (OTEL-05)
  - **Current fact:** in interactive sessions, a server-managed `OTEL_EXPORTER_OTLP_ENDPOINT` with any non-empty value always needs the user's approval in the managed-settings security dialog. A rejection stops the session (`error.type` `consent_rejected`).
  - **Change:** add this dialog to the startup screens that the 10 s `SessionStart` rule expects. The user answers it in the terminal.
  - **Evidence:** `pages/server-managed-settings.md:379,382`, `pages/monitoring-usage.md:1570`.
- **[medium] §A.10 startup exits** (OTEL-54)
  - **Current fact:** `managed_settings.trigger` is `startup`, `change` or `refused`. A `refused` event carries `error.type`: `helper_failed`, `policy_invalid`, `provider_not_allowed`, `consent_rejected`, `force_refresh_failed`, `gateway_rejected`, `version_below_minimum` (which also covers `requiredMaximumVersion`) or `_OTHER`. The refusal is not exported for an interactive session in an untrusted folder.
  - **Change:** map `error.type` to the startup-exit explanation, run the degrade matrix again on `trigger=change`, and note that an org can pin a maximum CLI version.
  - **Evidence:** `pages/monitoring-usage.md:1546,1555,1565,1573`.
- **[medium] §A.10 sources** (OTEL-55)
  - **Current fact:** `managed_settings.sources` can be `remote`, `plist`/`hklm`, `file`, `parent` or `hkcu`.
  - **Change:** add HKLM and HKCU registry policy to the §A.10 sources, including for the §A.6 OTEL check.
  - **Evidence:** `pages/monitoring-usage.md:1575`.
- **[low] §A.10 managed env** (OTEL-56) - `DISABLE_TELEMETRY`, `DO_NOT_TRACK` and `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` govern Anthropic's operational telemetry, not OTel export. The docs imply this but never state it. Don't classify them as OTEL keys, and confirm in a spike. `pages/monitoring-usage.md:44`, `pages/data-usage.md:40`, `pages/env-vars.md:270`.

#### §A.6 bullets 2-3 and Appendix B: the child environment

- **[high] §A.6 bullets 2-3** (OTEL-18, OTEL-11, OTEL-12)
  - **Current fact:** a settings-file `env` value replaces the inherited launch value: "the settings file value applies in most sessions". The only exception is a launch by the Desktop app or a self-hosted runner, and Dardanus is neither.
    - User settings may set every OTEL variable: the content flags, `OTEL_LOG_RAW_API_BODIES` (including `file:<dir>`), the beta tracing pair, selectors, endpoint, protocol, headers and `otelHeadersHelper`. Only project and local settings are restricted (2.1.282+).
    - A per-signal endpoint or protocol replaces the generic value for its signal. Per-signal `*_HEADERS` are merged into the generic headers.
    - So the default profile's `%USERPROFILE%\.claude\settings.json`, which Dardanus never edits, or a non-default profile's `settings.json` can turn content capture on or send exports elsewhere. Appendix B's strip alone does not make bullet 3 true.
    - Precedence is managed > `--settings` > local > project > user.
  - **Change:** move every non-secret OTEL variable into the per-session `--settings` `env`:
    - `CLAUDE_CODE_ENABLE_TELEMETRY=1`.
    - The `otlp` selectors for metrics and logs, plus `OTEL_TRACES_EXPORTER=none`.
    - Generic and per-signal `http/protobuf` protocols, and generic and per-signal endpoints (`http://127.0.0.1:<port>/v1/metrics`, `/v1/logs`).
    - The two intervals, `OTEL_METRICS_INCLUDE_ENTRYPOINT=true` and `OTEL_LOG_MANAGED_SETTINGS=1`.
    - Explicit `"0"` for the five content flags and `ENABLE_BETA_TRACING_DETAILED`.
  - **Change, token:** only `OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer <token>` stays in the process env (§9.3). Use a token alphabet that needs no escaping, such as hex, because how `,` `=` `%` inside a value are parsed is undocumented. State the side effects:
    - A user-settings headers value replaces the token, so exports are rejected and OTEL is unavailable for that session.
    - User per-signal headers are merged in.
    - A user `otelHeadersHelper` adds headers. A documented gateway case sends the helper's `Authorization` in place of the token.
  - **Change, receiver:** check the bearer, accept only the two paths, and never log or store request headers.
  - **Change, fallback:** treat OTEL as unusable for a profile whose user settings set `otelHeadersHelper`. Optionally skip OTEL whenever they set `OTEL_*` or `BETA_TRACING_ENDPOINT`, reading key names only.
  - **Change, bullet 3:** reword it to "the process env carries no `OTEL_LOG_*` and the `--settings` env pins the content flags to `0`".
  - **Evidence:** `pages/env-vars.md:103,517,522`, `pages/settings-reference.md:2460,2461,2468,2489,5410`, `pages/settings.md:160,212`, `pages/server-managed-settings.md:393`, `pages/monitoring-usage.md:96,104,118,119,190,365,408`, `pages/claude-apps-gateway-deploy.md:417`.
- **[high] Appendix B.2; §A.6 bullet 3; B.7** (OTEL-24)
  - **Current fact:** `ENABLE_BETA_TRACING_DETAILED`, `BETA_TRACING_ENDPOINT` and the alias `ENABLE_ENHANCED_TELEMETRY_BETA` carry none of the stripped prefixes, so a value in the user's default environment reaches every spawned `claude`.
    - The beta pair diverts logs and traces to `BETA_TRACING_ENDPOINT`, together with the identity attributes (`user.email`, `user.account_uuid`, `user.account_id`, `organization.id`). Content attributes still need their own `OTEL_LOG_*` gate, so the main risk is the diversion, not content capture.
    - Interactive sessions need org allowlisting for the beta; `-p` and Agent SDK sessions do not, so spikes and §A.13 structured mode are exposed.
    - Both beta variables can also come from user settings `env`, and `scripts/clean-env.ps1` does not remove them.
    - Undocumented: whether the bearer token also goes to `BETA_TRACING_ENDPOINT`, and whether the beta flag turns export on without `CLAUDE_CODE_ENABLE_TELEMETRY`. Code Mode lists it as a separate cause of "OpenTelemetry is on".
  - **Change:**
    - Add the three names to the B.2 explicit removal list.
    - Extend §A.6 bullet 3 to these names plus `CLAUDE_CODE_ENHANCED_TELEMETRY_BETA` and any traces exporter other than `none`, because Dardanus uses no traces.
    - Cover the three names in the B.7 poisoned-env test and in `clean-env.ps1`.
    - Optionally pin `"ENABLE_BETA_TRACING_DETAILED": "0"` in `--settings`.
  - **Evidence:** `pages/env-vars.md:189,487`, `pages/monitoring-usage.md:202,206,367,391,1690`, `pages/settings-reference.md:2479`, `pages/code-mode.md:303`.
- **[medium] §A.6; §9.3** (OTEL-19)
  - **Current fact:** since 2.1.282, project and local settings can't turn telemetry on, choose its destination or capture content. Their `none` or off values don't override the launch env, `--settings` or managed settings. However, `OTEL_RESOURCE_ATTRIBUTES` and the interval, timeout and compression variables still apply from project and local settings, and they beat the process env. Whether project settings apply `OTEL_METRICS_INCLUDE_*` is not stated.
  - **Change:** pin the intervals, compression, the OTLP timeout and the `OTEL_METRICS_INCLUDE_*` flags in `--settings`. The receiver should rate-limit, ignore custom attributes, and tolerate a missing `session.id` or `app.entrypoint`.
  - **Evidence:** `pages/monitoring-usage.md:69`, `pages/settings-reference.md:2489`, `pages/env-vars.md:557`, `external/changelog-2.1.260-2.1.299.md:1501`.
- **[medium] §A.6 include flags** (OTEL-50, OTEL-48)
  - **Current fact:** the brief sets only ENTRYPOINT. The defaults are:
    - SESSION_ID true.
    - VERSION false.
    - ACCOUNT_UUID true; it covers both `user.account_uuid` and `user.account_id`.
    - ENTRYPOINT false.
    - RESOURCE_ATTRIBUTES true.
    - REPOSITORY false (2.1.269+).
  - `organization.id`, `user.email`, `user.id` and `terminal.type` have no switch.
  - **Change:** set these in `--settings`: SESSION_ID=true, ACCOUNT_UUID=false, ENTRYPOINT=true, RESOURCE_ATTRIBUTES=false, REPOSITORY=false. Drop email, `organization.id` and `user.id` at ingest.
  - **Evidence:** `pages/monitoring-usage.md:154,155,158,159,459,631-635`, `pages/env-vars.md:523`.
- **[medium] §A.6; §8.6; §10.5 3b** (OTEL-29)
  - **Current fact:** metrics default to delta temporality. Each export carries only the increment, per series (split by `session.id`, model, type, `query_source` and similar attributes), and a lost or rejected export loses its increment.
  - **Change:** state the temporality in §A.6. Either sum the deltas, or set `OTEL_EXPORTER_OTLP_METRICS_TEMPORALITY_PREFERENCE=cumulative` in `--settings`.
  - **Evidence:** `pages/monitoring-usage.md:132,738`.
- **[medium] §A.6; §A.12 gate** (OTEL-63)
  - **Current fact:** `code-mode.md` says Code Mode can't start with OTel export on. The 2.1.329 CHANGELOG says Code Mode now works with OTel events and metrics, and only tracing keeps it off; the two sources disagree. On 2.1.327 and 2.1.328, which are inside the gate, Dardanus's OTEL would disable Code Mode, a visible difference from a plain terminal.
  - **Change:** turn Dardanus OTEL on only from 2.1.329, or show that Code Mode is off because of Dardanus telemetry. Never enable tracing. Verify on 2.1.330.
  - **Evidence:** `pages/code-mode.md:60,303`, `external/changelog-2.1.300-2.1.330.md:153`.
- **[low] Appendix B.2; §10.1; §A.13** (OTEL-25) - `-p` and Agent SDK sessions read `TRACEPARENT`/`TRACESTATE` and stamp the caller's trace and span IDs on every event record. Add both to the B.2 removal list. `pages/monitoring-usage.md:221,223`.
- **[low] §10.5 3b fallback; spikes** (OTEL-62) - Exporter failures appear as `[3P telemetry]` debug-log errors. `CLAUDE_CODE_OTEL_DIAG_STDERR=1` would print them into the PTY. Since 2.1.328, `/status` and `claude doctor` flag an exporter that has no endpoint. Use `--debug-file` in spikes and never set DIAG_STDERR for PTY sessions. `pages/monitoring-usage.md:44`, `pages/env-vars.md:358`, `external/changelog-2.1.300-2.1.330.md:284`.
- **[low] §A.8** (OTEL-64) - `session.count` has `start_type` `agents_view` for the `claude agents` dashboard. Don't pass OTEL variables to utility calls (`claude agents --json`, `auth status`, `doctor`), and ignore `agents_view` at the receiver. `pages/monitoring-usage.md:708`.

#### §A.6 bullet 6 and §9.5: identity attributes

- **[high] §A.6 bullet 6; §9.5** (OTEL-49)
  - **Current fact:** the five-name deny-list is incomplete. These can also reach the receiver:
    - `user.groups` and `identity.source: gateway-oidc` on gateway sessions, where `user.id` is the IdP subject.
    - Resource `host.name` and `host.id`; on Windows, `host.id` is the unhashed MachineGuid. This needs 2.1.326+ with `OTEL_RESOURCE_INCLUDE_HOST=1`, which user settings, managed settings or the shell can set.
    - `vcs.*`, with INCLUDE_REPOSITORY.
    - `workspace.host_paths` and `ccr.session.id`.
    - `anthropic.plan`, `anthropic.seat_type`, `anthropic.provider` and `anthropic.custom_base_url` (2.1.317, in the CHANGELOG only).
    - Every `OTEL_RESOURCE_ATTRIBUTES` key. A trusted repo can probably inject these (an inference).
    - Content attributes, if user settings turn a gate on.
    - The free-text `error` on `api_error`, which has no gate.
  - **Change:** replace the deny-list with an allowlist, applied before storage and before any log output. Store only:
    - event name, timestamp and sequence
    - `session.id`, `prompt.id`, `agent_id`, `parent_agent_id`, `workflow.run_id`, `workflow.name`
    - model, token counts, cost, `duration_ms`, `status_code`, `attempt`
    - `tool_name`, `decision`, `source`
    - `app.entrypoint`, `terminal.type`, `service.version`
  - Drop everything else; `organization.id` is used only transiently for §5.3. Pin `OTEL_RESOURCE_INCLUDE_HOST=0`, REPOSITORY=false and the content gates off in `--settings`, and check that precedence in a spike.
  - **Evidence:** `pages/monitoring-usage.md:180,459,628,638,640,651,832,930,1851,1883`, `external/changelog-2.1.300-2.1.330.md:1779`, `pages/settings-reference.md:2460,2484,2487`.

#### §5.3 identity pinning

- **[high] §5.3 bullet 3; §A.6 useful list** (OTEL-53, OTEL-52)
  - **Current fact:** `claude_code.auth` (`event.name` "auth") is logged when `/login` or `/logout` completes. It carries `action`, `success`, `auth_method`, `error_category` and `status_code`, and has existed since at least 2.1.295.
    - Comparing `organization.id` alone misses an account switch within the same org.
    - `organization.id` is present only when authenticated. It is absent with an API key or a third-party provider, and before sign-in.
    - A custom resource key never overrides a built-in attribute that is present.
  - **Change:**
    - On any auth event, mark identity as unverified and warn at once.
    - On a logout, or on a login with `success="true"`, stop as §5.3 says unless the `organization.id` on the following events matches the pin. After an auth event, treat a missing `organization.id` as a mismatch. Otherwise treat it as unknown, not as a change (OTEL-52).
    - Keep the continuous comparison as the primary check, because changes made outside the session emit no documented event.
    - Set RESOURCE_ATTRIBUTES=false.
    - Never store `auth_method` or `error_category`.
  - **Evidence:** `pages/monitoring-usage.md:459,631,1206,1208,1213,1216-1220,1690,1694,1733`, `external/github-CHANGELOG.md:3044`.

#### §8.6 usage

- **[high] §8.6** (OTEL-57)
  - **Current fact:** "API-equivalent estimate" holds: cost is computed on the client at list price, times 1.1 for data residency. The exception is a managed `modelPricing` table (2.1.242+), which moves every figure, OTel included, to contracted rates, and no field says which basis was used. "Not billed on a subscription" is wrong in four cases:
    - Fast mode: "Fast mode usage draws directly from usage credits, even if you have remaining usage on your plan".
    - Usage past the plan limit while usage credits are on.
    - Team/Enterprise organizations on usage-based billing.
    - API-key and cloud-provider profiles.
  - **Change:** choose the label per profile.
    - Base label: "Estimate at API rates (or your organization's configured rates if a managed modelPricing table applies); not an invoice".
    - Add "plan usage is not billed per dollar" only for subscription profiles that are not on usage-based billing.
    - Mark cost from `speed="fast"` requests as paid from usage credits.
    - Never show "not billed" in the four cases above.
    - Learn the `anthropic.plan`/`anthropic.seat_type` values in a spike.
  - **Evidence:** `pages/costs.md:21,25,38,131,161,181`, `pages/settings-reference.md:611`, `pages/monitoring-usage.md:747,1626`, `pages/fast-mode.md:133,139`, `pages/interactive-mode.md:790`, `external/github-CHANGELOG.md:1781,7164`.

#### §A.6 bullet 4 and §A.9: receiver and attribution

- **[medium] §A.6 bullet 4** (OTEL-26, status not_found)
  - **Current fact:** the docs don't describe the receiver side: response body, partial success, or retry on non-2xx. On the client side:
    - http/protobuf and http/json exports send `Content-Length`; chunked encoding was dropped in a 2.1.212 fix.
    - The export timeout is 25 s, also the `OTEL_EXPORTER_OTLP_TIMEOUT` maximum since 2.1.323.
    - The shutdown flush defaults to 2000 ms.
  - **Change:** keep the design, which follows the OTLP spec. Reply immediately, cap body size by `Content-Length`, and capture real requests in S2.
  - **Evidence:** `pages/monitoring-usage.md:135`, `external/changelog-2.1.150-2.1.259.md:1194`, `external/changelog-2.1.300-2.1.330.md:1277`, `pages/env-vars.md:361`.
- **[low] §A.6 bullet 4; §A.9** (OTEL-20, OTEL-28)
  - **Current fact:** keying by token holds. OTel reads its variables once at startup, so the token and destination are fixed for the life of the process, across `/clear`, `/resume`, `/branch` and `/cd`. Rotating the token needs a relaunch; the sign-in exception is covered under OTEL-04.
    - `event.sequence` counts per process and keeps counting across `/clear`.
    - A resume without fork keeps `session.id` but takes `event.sequence` values from the resuming process, so values can repeat.
  - **Change:** split by `session.id` within one token, and order events by `event.timestamp`, then by `event.sequence`.
  - **Evidence:** `pages/env-vars.md:75`, `pages/server-managed-settings.md:270`, `pages/settings-reference.md:5410`, `pages/monitoring-usage.md:627,810`.

#### §A.6 bullet 5 and §A.4: events Dardanus relies on

- **[medium] §A.6 bullet 5 `user_prompt`** (OTEL-34)
  - **Current fact:** the event is also logged for turns Claude Code starts on its own. The prompt is redacted by default, but built-in command names (`clear`, `compact`) are sent verbatim in `command_name`. Since 2.1.325, a message sent while tools run gets its own event with `delivery.mode` `mid_turn`, an attribute not in the documented list. Since 2.1.300, a prompt rewritten by a mod's `prompt.submit` hook is recorded as rewritten.
  - **Change:** never treat it as a human-input signal. Use it for turn boundaries (`prompt.id`) and to spot built-in commands.
  - **Evidence:** `pages/monitoring-usage.md:820,831,834`, `external/changelog-2.1.300-2.1.330.md:1033,2616`.
- **[medium] §A.6 bullet 5 `query_source`** (OTEL-41)
  - **Current fact:** there are two vocabularies. On events it is a subsystem string (`repl_main_thread`, `compact`, a subagent name). On cost and token metrics it is a category: `main`, `subagent`, `auxiliary`, `plugin_model_complete` or `plugin_model_classify`. On spans it needs detailed beta tracing.
  - **Change:** handle the two vocabularies separately, and use the metric category to split main from subagent usage.
  - **Evidence:** `pages/monitoring-usage.md:266,746,913`.
- **[medium] §A.6 bullet 5; §4.3** (OTEL-42)
  - **Current fact:** the correlation keys are `prompt.id`, `tool_use_id` (equal to the hooks' value), `request_id`, `message.uuid` (matching transcript entries) and `event.sequence`. Joins against the transcript are version-specific. `assistant_response` stays redacted but carries `response_length`.
  - **Change:** join OTEL to hook records by `tool_use_id` and to turns by `prompt.id`, and tag each join with the CLI version.
  - **Evidence:** `pages/monitoring-usage.md:798,803,804,812,849`.
- **[medium] §A.4 fallbacks; §A.6** (OTEL-45)
  - **Current fact:** `plugin_loaded` and `hook_registered` (with `hook_source` `pluginHook` and `plugin_id_hash`) are logged at session start. They report configured inventory, not liveness:
    - Under safe mode, `allowManagedHooksOnly`, `allowManagedModsOnly` or the remote mod switch, the plugin can show as loaded while its hooks or mod are inactive.
    - The hook type enum has no module type, so mod hooks are not inventoried.
    - `has_hooks` was wrong for hooks-module plugins before 2.1.299.
    - Non-official plugin names are redacted to "third-party", and the hash algorithm is undocumented.
    - The `plugin.scope` and `enabled_via` values for an @inline `--plugin-dir` plugin are undocumented.
  - **Change:** use the events as an inventory check, matching on a `plugin_id_hash` learned in S2. Treat a missing event as negative only after S2 confirms the events fire for the bridge plugin. Never treat their presence as proof that the bridge works.
  - **Evidence:** `pages/monitoring-usage.md:1280,1290,1293,1294,1296,1302,1361,1372,1373,1377,1394`, `pages/plugins__loading.md:53`, `pages/plugins__mods__troubleshoot.md:29,32`, `external/github-CHANGELOG.md:2750`.
- **[medium] §A.12; §10.5 3b** (OTEL-51)
  - **Current fact:** every export's resource carries `service.name` (`claude-code` for terminal sessions), `service.version`, `os.type`, `os.version` and `host.arch`. The meter name is `com.anthropic.claude_code`.
  - **Change:** use `service.version` per token to confirm the running CLI version and re-check the §A.12 gate. Use `service.name` as a second honest-identity check. `OTEL_METRICS_INCLUDE_VERSION` is not needed.
  - **Evidence:** `pages/monitoring-usage.md:1832,1833,1834,1839`.
- **[low] §A.6 bullet 5** (OTEL-46) - `claude_code.safety_event` existed only in 2.1.307-2.1.311 (added 2.1.307, stopped 2.1.312). No setting turns it back on; older sessions stop at the next flag refresh, except sessions that don't fetch flags (Bedrock, Agent Platform, Foundry). Don't build on it; use `tool_decision`. `external/changelog-2.1.300-2.1.330.md:2042,2068,2294,2297`, `pages/monitoring-usage.md:1092,1093,1095,1097`.
- **[low] §A.4; §10.5 3b fallback** (OTEL-47) - A mod's `telemetry.log` hook with `{ to: 'collector' }` can deny any record bound for the collector. Where the built-in guard loads, such hooks from user-installed mods are passed over from 2.1.328. Treat OTEL as best-effort and keep the statusline/mod fallback. `pages/plugins__mods__reference.md:206`, `pages/plugins__mods__admin.md:120`.
- **[low] §5.2 step 6; §A.9** (OTEL-44) - `permission_mode_changed` (`from_mode`, `to_mode`, `trigger`) and the `permission_mode` field on `tool_decision` can feed the effective-permission-mode display. `pages/monitoring-usage.md:1069,1192,1200`.
- **[low] §5.6; §A.1** (OTEL-43) - `retention_sweep` (2.1.227+) carries `period_days` and can confirm the 3650-day pin. A missing event only means no sweep ran. `pages/monitoring-usage.md:1509,1529`.

#### §8.5 and §6.3: Tasks pane

- **[medium] §8.5; §6.3 Workflow** (OTEL-36 not_found, GAP-OTEL-02, GAP-OTEL-05, GAP-OTEL-03)
  - **Current fact:** there is no workflow lifecycle event: no start, finish, status or phase event.
    - `workflow.run_id` and `workflow.name` are on events only, never on metrics. The identical span attributes need beta tracing, which Dardanus doesn't set.
    - OTEL can group a run and give its tokens and cost, by summing `api_request` per `workflow.run_id`.
    - Agent counts are approximate only: distinct `agent_id` values (2.1.310+), nested agents included, agents with no API or tool call yet missing.
  - The verifier added two points:
    - `background_tasks[].status` covers in-flight runs only, because the final result arrives later as a task completion.
    - Planned phase titles are in the script's optional `meta.phases`, visible in Workflow `tool_input` for inline scripts. Live per-phase counts exist only in the TUI.
  - **Change:**
    - §8.5 and §6.3: OTEL gives grouping and tokens only.
    - Workflow.tokens is the sum of `api_request` tokens per `workflow.run_id`. Never split the token or cost counters per workflow.
    - Take status from `background_tasks` (in-flight runs), OSC 7501 or the mod.
    - Keep the "/workflows in the terminal" fallback for phases.
  - **Evidence:** `pages/monitoring-usage.md:202,270,308,648,652,654,1319`, `pages/hooks.md:2871,2877`, `pages/workflows.md:84,321`, `pages/agent-sdk__typescript.md:3626,4567` (the last two cited by the verifier).
- **[medium] §8.5; §A.6 `workflow.name`** (OTEL-40, GAP-OTEL-04)
  - **Current fact:** user-authored names, and edited copies of built-in scripts, are sent as `custom` unless `OTEL_LOG_TOOL_DETAILS=1`, which §A.6 forbids. Only unmodified built-in workflow names come through verbatim.
  - **Change:** treat `custom` as unknown. Take the name from `background_tasks[].name` (type `workflow`) on Stop/SubagentStop, or from OSC 7501 or the mod. Never turn on TOOL_DETAILS to get names.
  - **Evidence:** `pages/monitoring-usage.md:653`, `pages/env-vars.md:521`, `pages/hooks.md:2883`.
- **[low] §6.3; §A.11** (GAP-OTEL-06) - `workflow.run_id` (prefix `wf_`) matches the Workflow tool result's `runId`. The tool result carries `taskId` and `runId` as separate fields, and `background_tasks[].id` is most plausibly the `taskId`. So merging rows on id equality is likely wrong; join through the tool result, and verify in a spike. `pages/monitoring-usage.md:652`, `pages/hooks.md:2875`, `pages/agent-sdk__typescript.md:4572,4575` (verifier).
- **[low] §A.6; §8.5** (GAP-OTEL-07, OTEL-37) - Event `agent_id` is absent on main-session and in-process teammate events, so OTEL cannot place teammates. `parent_agent_id` means the spawner or the last resumer. Take teammates from `background_tasks` (type `teammate`), SubagentStart or OSC 7501. `pages/monitoring-usage.md:268,654,655`, `external/github-CHANGELOG.md:8027`.

#### §9.3 and §10.2 S2

- **[medium] §9.3** (OTEL-21)
  - **Current fact:** Claude Code passes no `OTEL_*` variable to the Bash tool, hooks, MCP servers or language servers. So the OTLP bearer token never reaches agent commands or the relay hooks. `CLAUDE_CODE_ENABLE_TELEMETRY` has no `OTEL_` prefix and is not covered.
  - **Change:** note this as defense in depth, not a boundary; §3.11 still applies.
  - **Evidence:** `pages/monitoring-usage.md:71`.
- **[medium] §10.1; §10.2 S2** (OTEL-61)
  - **Current fact:** an interactive session emits `session.count`, `plugin_loaded`, `hook_registered` and `managed_settings_resolved` at start with nothing typed, all with the standard attributes. Whether they export before the trust prompt is answered is undocumented.
  - **Change:** S2 can check `app.entrypoint`, `terminal.type` and plugin-hook registration on an idle PTY TUI in an already-trusted scratch folder.
  - **Evidence:** `pages/monitoring-usage.md:42,1280,1361`.

### Needs CLI or spike

- **[high] §A.6 bullet 2; §9.3; Appendix B.1** (OTEL-22) - It is undocumented whether OTLP exports to `http://127.0.0.1:<port>` bypass a user's `HTTPS_PROXY`. The loopback bypass is documented for WebSocket only, and 2.1.323 fixed only the default `localhost:4318`. **S2:** set a dummy proxy and check OTLP and HTTP hooks. If they don't reach loopback, add `127.0.0.1,localhost` to `NO_PROXY` in Appendix B.3, merged with the user's value. `external/changelog-2.1.300-2.1.330.md:1274,1818`, `pages/network-config.md:40,42`.
- **[high] §10.2 S2; §10.5 3b** (OTEL-59) - Which `app.entrypoint` value `-p`, `--bg` and `attach` sessions report is undocumented. **S2:** run the check on an interactive PTY session. Record the `-p` and **S9** `--bg` values separately. `pages/monitoring-usage.md:630,1612`.
- **[high] §10.2 S2; §10.5 3b** (OTEL-60) - How `terminal.type` is detected under `TERM_PROGRAM=Dardanus` is undocumented. **S2:** record the value. Accept `Dardanus`, an absent value or a generic one, and fail only on another product's name. `pages/monitoring-usage.md:636`.
- **[medium] §9.3** (OTEL-27) - The Content-Type and Content-Encoding of http/protobuf exports are undocumented, and a repo can turn compression on. **S2 (receiver work in S6):** record both headers, then pin compression in `--settings` or accept gzip. `pages/monitoring-usage.md:135`, `pages/env-vars.md:557`.

Open questions raised by the delta items, to fold into the same spikes:

- **S3 + S6** (OTEL-04, OTEL-20), with the user's OK for any HKCU or Program Files policy; the user does every sign-in:
  - whether the bearer token reaches a managed-only-endpoint collector, tested with a second local receiver;
  - what reaches 127.0.0.1 before and after a startup sign-in of a Team/Enterprise dev profile;
  - whether the HKCU tier follows the removal rules.
- **S2/S6:**
  - whether `--settings` env outranks user settings for OTEL variables (OTEL-18, OTEL-49);
  - how `otelHeadersHelper` combines with `OTEL_EXPORTER_OTLP_HEADERS`, and whether `""` cancels a user helper (OTEL-18);
  - whether the bearer goes to `BETA_TRACING_ENDPOINT`, and whether the beta flag turns export on without `CLAUDE_CODE_ENABLE_TELEMETRY` (OTEL-24);
  - whether project settings apply `OTEL_METRICS_INCLUDE_*` (OTEL-19);
  - whether export still works with `DISABLE_TELEMETRY` set (OTEL-56);
  - the `anthropic.plan`/`anthropic.seat_type` values (OTEL-57);
  - Code Mode with OTEL on 2.1.330 (OTEL-63);
  - whether a custom `organization.id` resource key is emitted when the built-in one is absent (OTEL-52).
- **S2:**
  - `plugin_loaded`/`hook_registered` for the @inline `--plugin-dir` plugin, its scope, `enabled_via` and `plugin_id_hash` (OTEL-45);
  - a capture of real OTLP requests (OTEL-26);
  - whether session-start events export before the trust prompt is answered (OTEL-61);
  - whether `background_tasks[].id`, `taskId`, `runId` and the internal `wf_<id>` match (GAP-OTEL-06).
- **S3, user-run sign-in only:** whether `claude_code.auth` carries the new `organization.id`, and whether a sign-in outside the session under the same `CLAUDE_CONFIG_DIR` emits it (OTEL-53).

### Confirmed

- §A.6 bullet 1 - a managed `OTEL_EXPORTER_OTLP_*` value wins and removes conflicting developer variables. Exporter selectors follow per-key precedence, so Dardanus's would still apply (OTEL-01, OTEL-02; the OTEL-01 credentials refinement is merged into the OTEL-03 delta).
- §A.6 bullet 2:
  - `CLAUDE_CODE_ENABLE_TELEMETRY=1` is the required switch, ignored in project and local settings since 2.1.282 (OTEL-06).
  - `otlp` is valid for both selectors, and the logs exporter carries all `claude_code.*` events (OTEL-07, OTEL-08).
  - http/protobuf is supported and has been the default since 2.1.323; setting it explicitly is still right (OTEL-09).
  - The generic endpoint is a base URL with `/v1/metrics` and `/v1/logs` appended (OTEL-10).
  - Headers use the `key=value` format (OTEL-12; refinement merged into OTEL-18).
  - Intervals are in milliseconds, with defaults 60000 and 5000 (OTEL-13, OTEL-14).
  - `OTEL_METRICS_INCLUDE_ENTRYPOINT` defaults to false, was added in 2.1.152, and `cli` marks interactive sessions (OTEL-15).
- §A.6 bullet 3 - all five content variables exist and export content, truncated at 60 KB (OTEL-23).
- §A.6 bullet 4 - `/clear` replaces `session.id` (OTEL-28; refinement merged into OTEL-20).
- §A.6 bullet 5:
  - `api_request`: cost, micros, tokens with the cache split (2.1.300+), duration (OTEL-30).
  - `tool_result`: `tool_use_id` equals the hooks' value; `request_id` 2.1.310+; not emitted for rejected calls (OTEL-31).
  - `tool_decision` (OTEL-32). Refinement: Dardanus's hook-returned approvals show as `source=hook`. Label them "decided in Dardanus", and expect org telemetry to record them as hook decisions.
  - `api_error`: a single event after retries (OTEL-33).
  - `subagent_completed`: tokens of the final request only (OTEL-35).
  - `agent_id`/`parent_agent_id` 2.1.310+ (OTEL-37, OTEL-38).
  - `workflow.run_id` with prefix `wf_`, 2.1.202 (OTEL-39, GAP-OTEL-01).
- §A.6 bullet 6 - all five identity attributes are standard on every metric and event; `user.id` is a random installation ID (OTEL-48; refinement merged into OTEL-50).
- §5.3 - `organization.id` is the org UUID on every metric and event when signed in with a Claude account, and no flag removes it (OTEL-52; refinement merged into OTEL-53).
- §10.5 3b - `claude_code.token.usage`, `claude_code.cost.usage` and `api_request` carry per-request tokens and cost; `claude_code.session.count` is the documented export check (OTEL-58).
