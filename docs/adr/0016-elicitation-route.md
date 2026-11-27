---
status: proposed
date: 2026-11-24
decision-makers: lead agent (W3-07); the switch is flipped after V2 Q17 (W3-09)
---

# Elicitation route and `-p` plugin loading

Number assigned in W3-07 as 0015 and renumbered to 0016 at the merge, because W3-01c took 0015 (child-environment feature switches).

## Context and Problem Statement

An MCP server can ask the user for input (an elicitation, form or URL mode). On the structured transport (ADR 0008) Monolith took elicitations only through the bridge plugin's `Elicitation` HTTP hook: the generated plugin of a `-p` chat registers that one hook (`plugin::STRUCTURED_HOOK_EVENTS`), so every chat loads a plugin with `--plugin-dir`, carries the bridge's address and a hook token, and depends on a network endpoint for one kind of card. The CLI also sends an `elicitation` control request to a stdio host whenever no hook settled the request (protocol.md §1.5, P22; sdk.d.ts:4217-4243), and Monolith answered it with an error, so an elicitation the hook missed was lost. Under a managed `allowManagedHooksOnly` or `disableAllHooks` (W2-12's `noHookRoute`) the hook never runs at all. Roadmap W3-07 asks to move elicitations onto the chat's own channel and to decide whether `-p` chats still pass `--plugin-dir` once the hook is gone (L20).

## Decision Drivers

* Hard constraint 11 and ADR 0003: one network route less; nothing arriving on a bridge endpoint should be able to open a card.
* Hard constraint 4: an elicitation is answered only from the user's click; refusals decline, never accept.
* Hard constraint 8: under `noHookRoute` the feature degrades to what the policy leaves, without working around it.
* Hard constraint 9: the bridge template is fixed; a structured chat may only lose a hook, never gain one.
* Roadmap W3-07 Risks: if the real CLI sends no stdio elicitation while the hook is absent, the hook and `--plugin-dir` stay. V2 (W3-09, Q17) has not run.

## Considered Options

* A. Keep the hook as the only route (today).
* B. Serve `elicitation` control requests as cards and keep the hook behind one switch that V2 Q17 flips; without the hook, a `-p` chat loads no plugin at all (chosen).
* C. B, with the hook removed now, before V2.

## Decision Outcome

Chosen option: B.

* **The stdio route is always served.** An `elicitation` control request becomes the elicitation card (`Route::Elicitation`): the same options as the hook route (Submit, Open in browser, Decline, Cancel), the server's display copy (`title`, `display_name`, `description`), the form's field order (`property_order`), `declinedWhenUnanswered`. The user's click answers `{action, content?}`; only the schema's own fields go back, as MCP's flat values (strings, numbers, booleans, lists of strings; capped). `optionId: null` cancels, as on the hook route. "Deny and stop" is refused. A URL is offered only when it is an `http(s)` address, and the UI opens it only through the link dialog after the click. A changed runtime folder and an internal error decline. *Amended 2026-11-27 (quality round): the card has no expiry; no timer answers it (hard constraint 4).* `system/elicitation_complete` is stored (`elicitationCompleted`) and closes a URL card that is still open (`completed`) without writing an answer: the user finished in the browser, and Monolith chooses nothing for them.
* **One switch for the hook.** `AdapterConfig::elicitation_hook`, default `plugin::ELICITATION_HOOK`, **on until V2 Q17** shows that the real CLI sends `elicitation` control requests without the hook. While it is on, both routes exist: the CLI asks the hook first and sends the control request only when no hook settled it, so a request normally becomes one card (a hook that times out may still let the control request through, which then becomes its own card). The lead flips the constant after V2; nothing else changes.
* **Without the hook, no plugin (L20).** A structured chat with the switch off, or under `noHookRoute`, gets `bridge_port: None` in its `SessionPlan`: no `--plugin-dir`, no `plugin\` folder, no `enabledPlugins` or `disableAllHooks` in its `--settings`, no `CLAUDE_CODE_PLUGIN_DIR_WATCH`, and no `MONOLITH_BRIDGE_TOKEN` in its environment. The deny rules, the guards and the retention pin stay. A bridge `Elicitation` call that still arrives for such a chat is cancelled, never shown. `processStarted.elicitationHook` says which launch it was.
* **Followers.** W3-02a already shows the bridge's plugin row only for chats that loaded it. W3-02b keeps the `enabledPlugins` entry only while `--plugin-dir` is passed (L20).
* **Template (C9).** The embedded template is unchanged; a `-p` chat only loses its one hook. `ALLOWED_SETTINGS_KEYS` is unchanged (the serial slot of roadmap §2.2 needed no new key).

### Consequences

* Good, because an elicitation the hook missed is no longer lost, and under a managed hooks policy elicitations work at all.
* Good, because once the switch flips, a `-p` chat has no network endpoint and no token, and loads no plugin.
* Good, because the stdio route answers on the same channel and with the same proof model as `can_use_tool` cards.
* Bad, because until V2 both routes exist, so the hook route's code stays one more wave.
* Bad, because what the CLI does with its open request after `elicitation_complete` is not documented; Monolith writes nothing then (the TS SDK also lets a handler send no response, sdk.mjs `suppressControlResponse`). V2 confirms.

### Confirmation

* Runtime tests `crates/runtime-tests/tests/structured_elicitation.rs`, counted on fake-claude's stdin: a card answered only on a click, Decline, Cancel and a dismissal, an unanswered card that waits for the user, a URL card accepted only on a click and its completion stored, an open URL card closed by `elicitation_complete` with no answer, the launch arguments, settings, runtime folder and environment without the hook, the stdio route under `allowManagedHooksOnly`, and the hook route still working with the switch on.
* Unit tests: `plugin::tests::a_structured_session_without_the_hook_loads_no_plugin`, `structured::interactions::tests` (the card and its answers, web addresses only, caps), `stream::system::tests::elicitation_complete_is_stored_and_signalled`.
* V2 (W3-09) Q17: with and without the hook, whether the CLI sends the control request, what it does on `elicitation_complete` with the request open, and the request's exact fields. Then the lead sets `STRUCTURED_ELICITATION_HOOK = false`.

**Note (CT-1, 2026-11-25).** The generated settings no longer set `disableAllHooks: false` when the account's own settings file turns every hook off (`hooks_config::account_hooks_off`): that would have overridden the user's own choice. Such a chat has no hook route, as with a policy's `noHookRoute`; elicitations then arrive only as stream requests.

## Pros and Cons of the Options

### A. The hook only

* Good, because nothing changes.
* Bad, because elicitations the hook misses are lost (P22), the managed hooks policy turns them off, and every `-p` chat keeps a network route and a plugin for one card kind.

### B. Both routes, one switch flipped after V2

* Good, because it ships the route and its tests now and removes the hook without risk once the real CLI is checked.
* Bad, because the switch and the second route live until V2.

### C. Remove the hook now

* Good, because the code is simplest.
* Bad, because roadmap W3-07 Risks and the merge order make the removal depend on V2; if the real CLI does not send the control request without the hook, elicitations would stop.

## More Information

* Roadmap W3-07, L20, §2.2 (the plugin allowlist hotspot); protocol.md §1.5, P22, Q17; cli-features.md B14; docs/design/chat-structured.md §3 and §22; docs/design/policy.md (`noHookRoute`).
* Revisit after V2 Q17, and if a later CLI drops the control request.
