# runtime-tests

Dev-only end-to-end tests of the agent runtime (docs/design/session-runtime.md,
docs/design/chat-structured.md). Every test runs the real loopback bridge and `fake-claude` on
pipes; the sign-in terminal runs in a real pseudo console. No test starts the real `claude` or
calls a model.

The crate has no library. Its `[[bin]]` target compiles the sources of `fake-claude` under
another name (`rt-fake-claude`), so cargo builds it with the tests and passes its path as
`CARGO_BIN_EXE_rt-fake-claude`; a stale or missing build of that crate can never be picked up.
It is never shipped.

The provider runs with:

- `exe_override` = the fake (the version gate still applies; the launcher size floor is 0);
- a fixed base environment with a temporary `USERPROFILE`, `LOCALAPPDATA` and `TEMP`, and the
  fake's knobs (`FAKE_CLAUDE_AUTH`, `FAKE_CLAUDE_VERSION`, `FAKE_CLAUDE_LOG`, …). The Appendix B
  environment builder is unchanged; the knobs pass because the builder keeps every name it does
  not strip;
- the inbox ConPTY for the sign-in terminal.

```powershell
cargo test -p runtime-tests
```
