# runtime-tests

Dev-only end-to-end tests of the Claude session runtime (`monolith-adapter-claude`'s
`ClaudeAdapter` and `ClaudeSession`, docs/design/session-runtime.md). Every test runs the real
loopback bridge, the real relay and `fake-claude` in a real pseudo console. No test starts the
real `claude` or calls a model.

The crate has no library. Its two `[[bin]]` targets compile the sources of `fake-claude` and
`monolith-relay` under other names (`rt-fake-claude`, `rt-relay`), so cargo builds them with the
tests and passes their paths as `CARGO_BIN_EXE_rt-fake-claude` and `CARGO_BIN_EXE_rt-relay`; a
stale or missing build of the other crates can never be picked up. They are never shipped.

The adapter runs with:

- `exe_override` = the fake (the version gate still applies; the launcher size floor is 0);
- a fixed base environment with a temporary `USERPROFILE`, `LOCALAPPDATA` and `TEMP`, and the
  fake's knobs (`FAKE_CLAUDE_AUTH`, `FAKE_CLAUDE_VERSION`, `FAKE_CLAUDE_TRUST`,
  `FAKE_CLAUDE_STEP_MS`, `FAKE_CLAUDE_LOG`). The Appendix B environment builder is unchanged;
  the knobs pass because the builder keeps every name it does not strip;
- the inbox ConPTY, except `bundled_conpty_reports_terminal_status`, which uses the verified
  cache that `scripts/fetch-conpty.ps1` fills (`MONOLITH_CONPTY_CACHE` or
  `%LOCALAPPDATA%\Monolith-dev\cache\conpty`) and prints `SKIP` when it is absent (no download
  from the tests).

```powershell
cargo test -p runtime-tests
```
