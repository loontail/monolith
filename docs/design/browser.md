# Browser: the pane, its identities and tools for agents

Date: 2026-11-24. Status: stub (W2-00a); the owning work packages fill it.

Owned by W4-08a (`docs/research/discovery-2026-11-22/roadmap.md` §5; it names this file) and W4-08b (roadmap §5), then W5-01, W5-02 and W5-03 (roadmap §6). Inputs: W3-10's spike (`docs/research/discovery-2026-11-22/spike-s8.md`) and its proposed ADR "Browser embedding and the in-band MCP route". Contract goes here: events (kind, payload, transient or stored), IPC commands, the in-band MCP route (tools and their cards), dev mocks (`apps/desktop/src/lib/dev/mocks/browser.ts`), and the fake-claude scenario. New events of this area are documented here, not in `chat-structured.md` §2.

## In place before the pane (W3-00)

- App commands and core permissions are granted to the webview labelled `main` only (`capabilities/default.json`, the app ACL manifest from `src/ipc/acl_commands.rs`); a pane webview with any other label gets none, whatever its origin (ADR 0003 T16, T19).
- The pane's WebView2 environment is created only after `webview_env::check_secondary_environment()` returns `Ok`; on `Err` the pane shows the refusals and creates nothing (ADR 0003 T20, T21, "Secondary WebView2 environments").

## Events

## IPC

## MCP route

## UI

## fake-claude

## Open questions
