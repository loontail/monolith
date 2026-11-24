## Policy, billing and branding

This area covers 95 claims. They were checked against the Claude Code legal page, the Usage Policy (AUP, effective 2026-11-12), the Consumer and Commercial Terms, the Trademark Guidelines, the Agent SDK pages and support articles 13189465, 15036540, 11145838, 11845131 and 17154008. Results: 33 confirmed, 60 deltas (36 new facts, 20 partially confirmed, 3 not found, 1 changed) and 2 that need the CLI or a spike. All twelve hard constraints still point the right way. No source forbids the PTY design and none explicitly approves it. The closest support is the legal page's carve-out for an end user who signs in to the unmodified binary "where a platform hosts Claude Code". The brief, however, omits several clauses that widen the release-blocker inquiry:
- non-compete clauses;
- the ban on restricting any built-in authentication method (the user's own API key included);
- the no-intermediation condition;
- the 13189465 "Developers" paragraph;
- brand permission for the non-affiliation notice.

On the product side, the current CLI has billing and survey dialogs that the §4.2 input gate cannot detect.

### Deltas

#### §1, §2 R3: scope and billing basis

- **[high] §1 (UX reference), R1, §13** (POL-02). Two non-compete clauses are missing from the brief:
  - Consumer Terms §3 bars using the Services "To develop any products or services that compete with our Services".
  - Commercial Terms D.4 bars building a competing product or service (a) and reverse engineering or duplicating the Services (b).

  Neither defines "compete". Whether they cover Monolith is an open legal question: Monolith is built with Claude Code, and R1 aims at parity with the desktop Code tab. It is also unclear whether "except as expressly approved by Anthropic" covers all of D.4(a). Brief changes:
  - add a §13 release-blocker question to Anthropic, asking whether approval is available;
  - record the answer in an ADR before publishing;
  - name both clauses in the §3 preamble;
  - optionally, word R1 as a multi-account, multi-vendor host for the user's own CLI, not a replica of the official app.

  Evidence: `external/legal-consumer-terms.txt:21,43,45`, `external/legal-commercial-terms.txt:21,41`, `pages/legal-and-compliance.md:15,16,24`.
- **[medium] §2 R3** (POL-04). The login prompt offers:
  - claude.ai subscription;
  - Team/Enterprise;
  - Console (keyless, or creating an API key);
  - a "3rd-party platform" wizard for Bedrock and Agent Platform only.

  A plain API key is not chosen on that screen. The CLI finds `ANTHROPIC_API_KEY` in the environment and asks the user to approve it. Foundry is set up through environment variables. Reword R3 to match, and note that the Appendix B clean env removes the env-var route for subscription profiles. `pages/authentication.md:15,28,29`.
- **[medium] §2 R3, Appendix B** (POL-07). Support 11145838: if `ANTHROPIC_API_KEY` is in the environment, Claude Code authenticates with it once the user approves it, and API charges apply instead of the plan. Cite this as the billing reason for Appendix B's stripping and for the `--settings` guard. The key-approval prompt is also a §3.4 dialog. `support-11145838 (web)`, `pages/authentication.md:284`.
- **[low] §2 R3** (POL-05, changed). Vertex is now "Google Cloud's Agent Platform"; the variable is still `CLAUDE_CODE_USE_VERTEX`. Use "Google Cloud's Agent Platform (Vertex)" in UI text and keep the variable name in code. `pages/authentication.md:9,270`.
- **[low] §1** (POL-01). The official claude.ai apps:
  - keep one active account at a time;
  - switch only between an individual and a Team/Enterprise account on the same email address;
  - need a log out and log in to reach an account on another email address.

  The "every chat in one place" half is unverified product positioning. Cite authentication.md "Log in with multiple accounts" (one `CLAUDE_CONFIG_DIR` per account) as the CLI mechanism behind R2. `external/support-13189465.txt:22,53,56,57`, `pages/authentication.md:50,56`.

#### §3 header: sources

- **[high] §3 header, §13** (GAP-POL-01). Consumer Terms §3 ban access "through automated or non-human means, whether through a bot, script, or otherwise". The exceptions are an Anthropic API key or a use Anthropic explicitly permits. The clause governs Free/Pro/Max/Ultra profiles and is the textual basis for §3.4, §4.4 and the §10.1 `-p` runs, but the brief never quotes it. Quote it in §3 and add it to the §13 watch list. `external/legal-consumer-terms.txt:43,50`, `pages/legal-and-compliance.md:16`.
- **[medium] §3 header** (POL-11, GAP-POL-09). Which terms apply to which profile:
  - The Commercial Terms govern Team, Enterprise and API use.
  - The Consumer Terms govern only Free/Pro/Max/Ultra.
  - The legal page sends every other use of names or logos to the Trademark Guidelines.

  The Commercial Terms have no automated-means clause: a search for automated, non-human, bot and script found only an unrelated back-up clause. Their restrictions are D.4 plus the AUP. In the §3 header, name both Terms with the profiles each governs, plus the Trademark Guidelines. Note that §3.4 applies to every profile regardless. `pages/legal-and-compliance.md:15,16`, `external/legal-commercial-terms.txt:41,47`.
- **[medium] §3 header, §4.1** (POL-13). The Consumer Terms make guidelines Anthropic posts on the Services part of Permitted Use, and bind users to supplemental terms posted from time to time. Support-article rules such as 13189465's therefore bind consumer accounts and can change without a new Terms version. The §13 re-checks must cover them. `external/legal-consumer-terms.txt:42,104`.
- **[low] §3 header, §13** (POL-12, GAP-POL-10, GAP-POL-11). Record these effective dates next to the AUP date:
  - Consumer Terms: 2025-10-08.
  - Commercial Terms: 2025-06-17 (marked "not for consumer use").
  - Trademark Guidelines: 2024-08-01.

  `external/legal-consumer-terms.txt:21,24`, `external/legal-commercial-terms.txt:21,28`, `external/legal-trademark-guidelines.txt:7`.
- **[low] §3 header** (POL-14). Consumer Terms §7 expect use with third-party integrations, at the user's own risk and under those parties' terms; they do not forbid such integrations. Optional README line. `external/legal-consumer-terms.txt:83`.

#### §3.1: unmodified binary

- **[high] §3.1, R3, §5.3, §14, Appendix B** (POL-06). The legal page's condition for running Claude Code in a product, which also requires the Commercial Terms: customers "may not remove, disable, or restrict any authentication method built into it". It names signing in with a Claude account and the user's own API key as such methods. authentication.md lists the `ANTHROPIC_API_KEY` env var as a built-in credential source with an approve-or-decline prompt.

  The brief is in tension with this:
  - only claude.ai sessions are allowed (R3, §5.3, §14);
  - Appendix B step 2 strips `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` and `CLAUDE_CODE_USE_*` from every spawn, the login terminal included;
  - step 5 blanks the same variables in `--settings`.

  "Restrict" is not defined, so the legal reading is open. Brief changes:
  - quote the condition verbatim in §3.1;
  - put questions (a) to (c) (the authMethod refusal, the step 2 strip, the step 5 blanking) to Anthropic through the legal page's contact-sales link under §13(2);
  - record the answer in an ADR;
  - if the answer is "restricts", change R3, §5.3, §14 and Appendix B steps 2 and 5 before release;
  - mark R3's "the CLI's own login screen still offers them" as the brief's own reading.

  `pages/legal-and-compliance.md:24,26,57,61`, `pages/authentication.md:272`, `brief-2026-11-22.md:73,86,159`.

#### §3.2: credentials, and §5.2 sign-in

- **[high] §3.2, §5.2** (POL-19). The legal page's "Authentication and credential use" paragraph has three sentences the brief never quotes. Third-party developers may not:
  - offer Claude.ai login in their own apps;
  - route requests through Free/Pro/Max/Ultra credentials on users' behalf;
  - collect, store or intermediate Claude.ai credentials or session tokens.

  Line 57 carves out an end user who signs in to the unmodified binary, also where a platform hosts Claude Code. The Agent SDK overview repeats the no-claude.ai-login rule, "Unless previously approved". Brief changes:
  - quote the paragraph in §3.2;
  - in §5.2 step 3, replace "`claude auth login` with the method the user picked" with "open a terminal running the CLI's own sign-in", with no Monolith login button or method picker. This step is the reader's interpretation: a Monolith-side picker could look like Monolith offering Claude.ai login.
  - list the paragraph among the §13 re-reads.

  `pages/legal-and-compliance.md:55,57`, `pages/agent-sdk__overview.md:45`, `brief-2026-11-22.md:88,152`.

#### §3.3: client identity, and the §4.4 billing label

- **[high] §3.3, §4.4, §4.1** (POL-21, GAP-POL-08). What the cache confirms:
  - Support 15036540 (update of 2026-10-07): the Max/Ultra/Team monthly API credits cover the Agent SDK and `claude -p` only when run with an API key from the linked Console organization; with a plan sign-in they still draw from plan limits.
  - The CLI records the launch surface in `app.entrypoint` (cli, sdk-cli, claude-vscode, claude-desktop, ...).
  - `-p` is officially "the Agent SDK via the CLI".
  - `CLAUDECODE` is set in Claude Code's child commands and in IDE terminals.

  Not verified: that 17154008 classifies `-p` usage by the surface that started it, with GitHub Action, IDE and desktop runs counting as Claude Code usage. That article is not cached and could not be re-fetched. "Other `-p` runs are Agent SDK usage" is an extrapolation, so do not add the GAP-POL-08 sentence until the article is re-read. Brief changes:
  - add 17154008 to the §13 watch list and to release-blocker step (1);
  - re-fetch its `-p` FAQ entry before citing it; if it confirms the classification, add one reason line to §3.3 or Appendix B (the rule itself does not change);
  - next to the §4.4 hedge "may be billed separately in future", state today's position: with a plan sign-in `-p` draws from plan limits; with an API key the monthly API credits cover it.

  `external/support-15036540.txt:22,30`, `pages/monitoring-usage.md:630`, `pages/headless.md:17`, `pages/plugins__cli-hints.md:23`.

#### §3.4: human-initiated input

- **[high] §3.4, §4.2** (POL-25). The current CLI has billing and policy dialogs that the brief does not name:
  1. The usage-limit options menu, also opened with `/rate-limit-options`. Rows: wait then continue automatically, don't continue automatically, and "Ask your admin for more usage" (2.1.318).
  2. The post-sleep `Press enter to continue` prompt, signalled by Notification `quota_auto_resume_stale`.
  3. The usage-credits menu (stop, switch to usage credits, upgrade; 2.1.323).
  4. The spend-limit raise-or-remove prompt.
  5. The `/usage-credits` admin-request confirmation.
  6. The API-credit offer. This item comes from a web summary of the support article and was not checked against a cached copy.
  7. The server-managed-settings security approval. It can appear at start or within an hour of a running session, and rejecting it exits Claude Code.
  8. Auto mode's classifier-charges notice, signalled by `agent_needs_input`.

  Since 2.1.234, automatic continue is on by default for interactive subscription sessions. The automatic wait (`Continuing automatically ... Esc to cancel`) is CLI-owned and allowed. The menu opens on its own only when automatic continue is off or one of the listed exceptions applies.

  The CHANGELOG shows keys typed as these menus open changing billing choices:
  - 2.1.326: Backspace and Enter as the spend-limit menu opened removed the monthly limit without asking.
  - 2.1.326: the usage-limit menu opened while the user was typing and erased the draft.
  - 2.1.327: a half-typed `!` command ran on an extra Enter after the usage-limit menu.

  No §4.2 gate condition is documented to fire for dialogs 1, 3, 4, 5 or 7. Brief changes:
  - extend the §3.4 dialog list;
  - make `quota_auto_resume_stale` a gate block;
  - block input-box writes during a usage-limit stop until the session is proven back at its prompt (see POL-27 below);
  - add a fake-claude gate test for each dialog, including keys that arrive as a menu opens.

  `pages/interactive-mode.md:742,748,756,785`, `pages/hooks.md:2583`, `external/github-CHANGELOG.md:445,640,645,1123,1739`, `pages/costs.md:137,143`, `pages/server-managed-settings.md:98,334`, `pages/auto-mode-classifier-billing.md:17`, `support-11145838 (web)`.
- **[high] §3.4, §4.2, Appendix B, §A.6** (POL-26). The brief does not name the session quality survey (`How is Claude doing this session?`) or its transcript-share follow-up (Yes / No / Don't ask again).
  - A Yes uploads the transcript, subagent transcripts and the raw session log. Since 2.1.224 it also uploads the last request's system prompt (CLAUDE.md included), tool definitions and model parameters. Shared transcripts are kept for up to 6 months.
  - The CHANGELOG has six keystroke-capture fixes between 2.1.92 and 2.1.328, so text the gate lets through right after a turn can land in these prompts.
  - Opt-outs: `CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY=1`; `DISABLE_TELEMETRY`; `DO_NOT_TRACK`; `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` (also turns off auto-updates; any value counts as set); `feedbackSurveyRate: 0`.
  - Appendix B step 2 drops the user's own `CLAUDE_CODE_DISABLE_*` opt-outs, while `DISABLE_TELEMETRY` and `DO_NOT_TRACK` pass through. Non-default profiles do not read `~/.claude/settings.json`.

  Brief changes:
  - name both prompts in §3.4;
  - add a gate condition keyed on the OTel `claude_code.feedback_survey` event: blocked from `appeared` or `transcript_prompt_appeared` until `responded`. The signal is coarse because logs export every 2 s.
  - add a spike for keystroke capture, and add the event to the §A.6 "Useful" list;
  - in Appendix B step 3, offer a per-profile `CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY=1` that the user chooses;
  - tell the user once when a parent opt-out was stripped;
  - never default to `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`.

  `pages/data-usage.md:30,32,34,38,40`, `external/github-CHANGELOG.md:351,784,6320,7246,7965,8929`, `pages/monitoring-usage.md:1501`, `pages/settings-reference.md:5622`, `pages/env-vars.md:270,451`.
- **[high] §3.4, §3.5** (POL-23). The legal page (Usage policy > Acceptable use) says advertised Pro, Max and Ultra limits "assume ordinary, individual usage of Claude Code and the Agent SDK". The brief does not quote it. Make it the primary basis for §3.5, next to:
  - 13189465's ban on routing third-party traffic against subscription limits;
  - the Consumer Terms ban on making an account available to anyone else.

  For §3.4, the Consumer Terms automated-means clause stays the primary basis. Precision: the sentence covers Pro/Max/Ultra only, says "individual" not "human", and states an assumption rather than banning automation. `pages/legal-and-compliance.md:44,48`, `external/legal-consumer-terms.txt:36,50`, `external/support-13189465.txt:32,33`.
- **[high] §3.4** (GAP-POL-02). The automated-means clause opens by also covering helping another person to access or use the Services. Cite it in §3.4, but label it an interpretation ("arguably also bars the developer or distributor from helping users automate"), not as the reason the rule binds the product. The verifier's reasons:
  - the Terms are a contract with the account holder, not with the software;
  - the texts that address products directly cover routing and identity, not automation (legal:55, 13189465:35, AUP:145).

  `external/legal-consumer-terms.txt:28,43,50`.
- **[medium] §3.4** (POL-24, GAP-POL-04). `/loop`, routines, `autoContinueAtUsageLimit` and agent view are documented Anthropic features. `autoContinueAtUsageLimit` has been on by default since 2.1.234, and scheduled tasks draw subscription usage just as interactive sessions do. Change the stated basis from "fine because the CLI owns it" to "Anthropic ships and documents it", which is the Consumer Terms explicit-permission exception. Monolith never starts, configures or answers these features for the user, including through its generated `--settings`. Do not adopt GAP-POL-04's "as long as the user enables it": the key is on by default. `pages/interactive-mode.md:795`, `pages/settings-reference.md:42,2680`, `pages/routines.md:462`, `external/legal-consumer-terms.txt:50`.
- **[medium] §3.4, §4.1** (GAP-POL-16). Zed's `agent.terminal_init_command` sends a launch command to the shell as if the user typed it, with no keystroke from them. Note that Monolith never types a launch command and spawns `claude.exe` directly. The Zed docs are web-only and were not verified against the cache; the note is consistent with §3.1 and §3.4 either way. `zed.dev/docs/ai/terminal-threads (web)`.

#### §3.6: branding

- **[medium] §3.6, §13(4)** (POL-32, POL-63). No source requires a non-affiliation notice. The two sentences of the notice are treated differently:
  - "It runs the Claude Code / Codex CLI that you install and sign in to yourself" is the explicitly permitted plain-text statement.
  - "Not affiliated with or endorsed by Anthropic" names Anthropic outside that carve-out. The legal page needs written permission for other uses of the names, the Consumer Terms "Use of our brand" clause needs prior written permission, and the Trademark Guidelines allow only specifically permitted uses.

  The sources do not say whether a disclaimer counts as a trademark "use". Brief changes:
  - call the notice a project choice, not an obligation;
  - send its exact wording as a brand-permission request to the contact the Consumer Terms name (not the legal page's sales link);
  - until the answer arrives, ship only the "runs Claude Code" sentence, or record in an ADR the decision to keep the disclaimer.

  The repo README already ships the full wording (`README.md:11`). Check OpenAI's half under the Appendix C per-vendor ADR. `pages/legal-and-compliance.md:29,61`, `external/legal-consumer-terms.txt:112`, `external/legal-trademark-guidelines.txt:12,15`, `pages/agent-sdk__overview.md:76`, `brief-2026-11-22.md:542`.
- **[medium] §3.6, §13** (POL-30). The Agent SDK branding rules also cover `claude -p`.
  - Allowed: "Claude Agent" (preferred in dropdowns), "Claude" inside a menu labeled "Agents", and "{YourAgentName} Powered by Claude".
  - Not allowed: "Claude Code", "Claude Code Agent", or visuals that mimic Claude Code.

  Specify the vendor label in the picker, and keep "runs Claude Code" for plain-text descriptions (About, README, tooltips). `pages/agent-sdk__overview.md:67,68,69,73,74,76`.
- **[medium] §3.6** (POL-31). The Trademark Guidelines (2024-08-01) allow brand elements only where specifically permitted, unaltered and without implied affiliation. A "neutral" glyph that resembles a Claude or Anthropic brand element would itself be a trademark use. Add: the glyph must not imitate their shape, colour or the Claude mark, and is reviewed at the release blocker. `external/legal-trademark-guidelines.txt:11,12,15`.
- **[medium] §3.6** (POL-33). The unmodified CLI's start-up banner shows a logo and the "Clawd" mascot, and §4.2 forbids altering CLI output, so "no vendor logos anywhere (app ...)" cannot hold literally. Make an exception for the CLI's own output inside the terminal pane. README screenshots must not show the banner. `pages/changelog.md:4638,8454`.

#### §3.9 to §3.12: self-imposed constraints

- **[medium] §3.12** (POL-37). The ban on calling Anthropic endpoints rests on the legal page's rule against collecting or intermediating Claude.ai session tokens; no public usage endpoint is documented. The telemetry and update-check half is self-imposed. Cite and label them that way. `pages/legal-and-compliance.md:55`.
- **[low] §3.9, §3.10, §3.11** (POL-36, not_found). No policy source mentions hooks, plugins, trust automation or bridge endpoints. Label constraints 9 to 11 as design and security constraints. Their indirect basis is the Consumer Terms automation clause and the AUP "Do Not Abuse Our Platform" section. `external/legal-aup.txt:142`.

#### §4.1: facts

- **[high] §4.1** (POL-44, POL-45, POL-46). The brief's summary of 13189465 drops its conditions. The full position:
  - Subscription plans can be used only by subscribers. Their usage is designed for ordinary use of native Anthropic apps, Claude Code included. The legal page says OAuth is exclusively for subscription purchasers.
  - For third-party tools, open-source projects included, the preferred route is API-key auth (Console or a cloud provider) or linked billing.
  - Anthropic "may at its discretion" let paid subscribers who have enabled usage credits use certain tools with plan-included services, and reserves the right to bill that use from usage credits, with the user paying. This is a reserved right, not current practice, and it sits in tension with the June 15 note in 15036540.
  - Prohibited, and open to enforcement: tools that misrepresent their identity to Anthropic's servers, route third-party traffic against subscription limits, or otherwise violate the terms. The Developers section applies the same ban to apps built for others. "Third-party traffic" is not defined.

  Replace the §4.1 sentence with this fuller text. `external/support-13189465.txt:19,20,32,33,35`, `pages/legal-and-compliance.md:54,57`, `external/support-15036540.txt:23`.
- **[high] §4.1, §13** (POL-58). Legal page line 57: the credential restrictions do not prevent an end user from signing in to the unmodified binary with their own subscription, "including where a platform hosts Claude Code". The brief does not cite it, though it is the official statement that fits the PTY design most directly. Its limits:
  - it exempts only from the line-55 authentication rules;
  - it holds only while sign-in completes in the CLI's own flow and the binary stays unmodified with every login method available;
  - it does not waive the line-24 Commercial Terms requirement (the POL-56 question);
  - line 59 allows enforcement without notice, and line 48 assumes ordinary, individual usage.

  13189465 still points developers to API keys. Add a verbatim fact bullet to §4.1, and name lines 55 to 59 in §13 release-blocker (1). `pages/legal-and-compliance.md:24,48,55,57,59`, `external/support-13189465.txt:35`.
- **[high] §4.1** (POL-50). "The interactive CLI in any terminal is normal interactive subscription usage" is supported piece by piece, not as a whole, and the wording is the brief's own. The pieces:
  - Claude Code works in any terminal.
  - Plan limits and OAuth are designed for ordinary (individual) use of Claude Code.
  - 17154008 lists interactive Claude Code in the terminal outside the monthly API credits.
  - The legal:57 carve-out leads into the Commercial Terms section (legal:24, 26-27).
  - 13189465 reserves usage-credit billing for third-party tools.

  No source names a third-party desktop host of the interactive CLI as ordinary subscription use, and none forbids it. Replace the sentence with this sourced chain and flag the platform-or-tool question as open (§13). Keep the precedents; mark Zed as unverified. `pages/terminal-config.md:9`, `pages/vs-code.md:50`, `pages/legal-and-compliance.md:24,48,54,57`, `external/support-13189465.txt:32,33`, `external/legal-aup.txt:145`, `pages/jetbrains.md:32`, `support-17154008 (web)`.
- **[high] §4.1, §13** (POL-48, not_found). 13189465 does not say whether a third-party GUI or terminal running the unmodified CLI is a "third-party tool". It was searched for terminal, wrapper, GUI, host, official, IDE and native. Brief changes:
  - cite it neither as permission nor as prohibition;
  - for the hosting case, cite legal:57 and link it to the Commercial Terms condition;
  - note the tension with the June 15 note in 15036540, and that the Consumer Terms require users to accept added fees before being charged;
  - record the open question in §13 step (2) and the policy ADR: is Monolith a "third-party tool" (13189465) or a platform hosting Claude Code (legal page), and can its usage be billed to usage credits?

  `external/support-13189465.txt:32,33`, `pages/legal-and-compliance.md:24,57`, `external/support-15036540.txt:23`, `external/legal-consumer-terms.txt:71`.
- **[high] §4.1, §13** (POL-59). The brief does not mention enforcement without notice:
  - the legal page says Anthropic may enforce its authentication and credential restrictions "without prior notice";
  - the Consumer Terms allow suspending or ending access, Subscriptions included, without notice on a believed breach;
  - 13189465 says prohibited tool use may be enforced against, though it does not itself say "without notice".

  Add this to §13 and cite it in §4.1. The re-check before release and on every update stays a release blocker. `pages/legal-and-compliance.md:55,59`, `external/legal-consumer-terms.txt:102,106`, `external/support-13189465.txt:33,35`.
- **[high] §4.1** (POL-42). 15036540 (last modified 2026-10-30) has no advance-notice promise today. One snapshot cannot show that it ever had one, or that it was removed in October. Replace the sentence with "as of 2026-11-22 the page has no advance-notice promise; when it was removed is unknown". Cite the only notice wording left: the Consumer Terms say Anthropic "will strive" to give reasonable notice before discontinuing a Service, and reserve the right to change Services without notice. `external/support-15036540.txt:20,22,23`, `external/legal-consumer-terms.txt:102`.
- **[medium] §4.1** (POL-39). No current source gives the 2026-05-13 announcement date or the word "monthly".
  - 15036540's June 15 note refers to previously announced changes for the Agent SDK, `claude -p` and third-party app usage.
  - Zed's blog (2026-05-20) confirms a separate, limited credit from June 15.
  - 17154008 (updated 2026-11-17) says the Agent SDK credit announced in June isn't available.

  Mark the date and "monthly" as unverified and add the 17154008 point. `external/support-15036540.txt:23`, `zed.dev/blog/terminal-threads (web)`, `support-17154008 (web)`.
- **[medium] §4.1** (POL-53, not_found). No cached Anthropic source mentions Zed "Terminal Threads". Zed appears only as a terminal that `/terminal-setup` supports. The claim rests on zed.dev pages, which were not verified here (not disproven). Brief changes:
  - attribute it as Zed's own statement (blog, 2026-05-20);
  - limit it to "runs the native CLI/TUI in Zed's terminal; the CLI handles sign-in";
  - re-check zed.dev before relying on it;
  - do not cite Zed's "only way ... with your existing subscription" line, which was written before the change was paused.

  GAP-POL-15 (in Confirmed) carries the same qualifier. `brief-2026-11-22.md:110`, `pages/terminal-config.md:9,31,38`, `external/support-13189465.txt:32`, `external/support-15036540.txt:23`.
- **[medium] §4.1** (POL-52). The plan articles say the plan or seat covers Claude Code in Cursor and other VS Code forks (third-party hosts running Anthropic's extension), billed like terminal use. vs-code.md also names Devin Desktop and Kiro. Add this as an Anthropic-sourced precedent; it is closer to Monolith than JetBrains. `support-11145838 (web)`, `support-11845131 (web)`, `pages/vs-code.md:49`.
- **[low] §4.1** (POL-43). 13189465 was last updated 2026-11-21 at 20:17 UTC, not on 2026-11-22. `external/support-13189465.html:1`, `external/support-13189465.txt:20`.
- **[low] §4.1, §2 R3** (POL-54). Since 2026-10-07, these plans include monthly Claude Platform credits for one linked Console organization:
  - Max: $100;
  - Ultra: $200;
  - Team: $20 or $100 per seat, pooled, capped at $500.

  The credits never cover interactive Claude Code, so they never apply to Monolith PTY sessions; they matter only for the deferred API-key profiles. `support-17154008 (web)`.
- **[low] §4.1, applied in §8.6** (POL-75). Team and Enterprise both have a usage-based billing variant (CHANGELOG 2.1.186). It is metered per request, with no reset windows, no `rate_limits` and no SDK usage report. For those profiles the cost figure tracks billed usage. It is still a list-price estimate unless the org deploys `modelPricing`. Brief changes to §8.6:
  - make the cost label depend on the billing mode;
  - for usage-based profiles, drop "Plan usage: run /usage in the terminal" and the "waiting for limit reset" text;
  - mark detection of this mode [verify]: no documented field reports it.

  `pages/costs.md:21,25,161,179,181`, `external/github-CHANGELOG.md:7164`, `pages/interactive-mode.md:790`, `pages/errors.md:1055`, `pages/statusline.md:344`, `pages/workflows.md:403`.
- **[low] §4.1** (POL-76). 2.1.144 renamed "extra usage" to "usage credits"; `/extra-usage` became `/usage-credits`, and the old name still works. Use "usage credits" in the UI and accept both terms in string matching. `external/github-CHANGELOG.md:7820`.
- **[low] §4.1** (GAP-POL-17). The official docs list Zed among the terminals `/terminal-setup` supports, and the CHANGELOG has Zed keymap fixes. None of these mentions concerns subscriptions. Optional line. `pages/terminal-config.md:31`, `pages/commands.md:156`, `external/changelog-2.1.300-2.1.330.md:352`.

#### §4.4: structured transport

- **[high] §4.4** (GAP-POL-07). Keeping structured mode off in public builds fits two sources: the SDK rule against third-party claude.ai login "Unless previously approved", and 13189465's usage-credit reservation. The personal build is a grey zone. The explicit `-p` permission is written for the user's own scripts, and no source permits a third-party GUI to drive `-p` with plan credentials. Add to §4.4: keep the flag off by default, and before enabling it for subscription profiles, ask Anthropic (§13 step 2) and record an ADR. `pages/agent-sdk__overview.md:45`, `external/support-13189465.txt:33`, `external/legal-consumer-terms.txt:50`.
- **[medium] §4.4, §13** (POL-55). The SDK overview says Agent SDK use is governed by the Commercial Terms, including when it powers products for others. Since `-p` is the SDK via the CLI, structured mode may bring the Commercial Terms into scope even for consumer accounts. Add this to §4.4 and to the Anthropic inquiry. `pages/agent-sdk__overview.md:80`.

#### §5.3: identity pinning

- **[medium] §5.3, Appendix B** (POL-08). An active `oidc_federation` Anthropic profile in `%APPDATA%\Anthropic` ranks above the claude.ai login, so requests and billing go to that Console organization. It sits outside every `CLAUDE_CONFIG_DIR`, so cleaning the environment cannot remove it (bare mode ignores it). Detect it through `claude auth status` (see POL-09) and warn the user instead of starting the session. `pages/authentication.md:292,300`.

#### §5.5 and §5.6: chats and retention

- **[medium] §5.5, R2** (POL-70). Under the Consumer Terms "Business Domains" clause, a consumer account on an employer-owned email address may be linked to the organization's enterprise account and monitored by its admin. Warn about this in §5.5 and in the add-profile flow. `external/legal-consumer-terms.txt:38`.
- **[medium] §5.5, §5.6** (POL-71). ZDR and the HIPAA configuration exist only on Enterprise, not Team. ZDR covers only requests signed in to the ZDR organization. Ask the HIPAA/ZDR question only for Enterprise profiles. Warn that moving a chat out of a ZDR organization loses ZDR for the re-sent history. `pages/zero-data-retention.md:9,36,54`.
- **[medium] §5.5, §5.6** (POL-72). On Enterprise, the HIPAA BAA covers the CLI and the Desktop Code tab, not the VS Code or JetBrains extensions. No source mentions third-party hosts, and Monolith's archive, index and event log are outside the BAA. For HIPAA-configured profiles, warn the user, and either turn these off by default or mirror the organization's policy. `pages/legal-and-compliance.md:39`, `support-11845131 (web)`.
- **[low] §5.1, §5.5, §5.6** (POL-74). Local transcripts are kept 30 days by default, but sessions started or last continued in Claude Desktop or Cowork are exempt by default. This affects the default-profile note and archive timing. `pages/data-usage.md:56,58`.

#### §10.2 S9: background sessions

- **[high] §10.2 S9, §6, §15** (POL-66). The billing half is documented:
  - background sessions draw subscription usage like interactive ones, each independently;
  - they use the same stored credentials;
  - `--bg` is rejected with `-p`.

  The "interactive" label is not documented:
  - `/status` shows the session kind as `background job · attached|unattended`;
  - `claude agents --json` gives `kind` = `background`;
  - `app.entrypoint` has no documented background value;
  - the usage-limit wait row is not offered;
  - agent view is a research preview;
  - no source covers background sessions that a third-party host starts.

  Brief changes:
  - replace the S9 [verify] with the documented text;
  - have S9 record the `/status` kind, the `--json` kind and `app.entrypoint`;
  - move the formal billing classification to the §13 inquiry; it is not a pass criterion;
  - keep it open in §15;
  - do not assume `kind` is "interactive" in Provider.policy;
  - expect no OSC 7501 status from background sessions.

  `pages/agent-view.md:21,45,53,517,810,838,854,1037`, `pages/interactive-mode.md:789`, `pages/monitoring-usage.md:630`, `pages/terminal-config.md:128`, `external/github-CHANGELOG.md:1008`.
- **[medium] §10.2 S9, §A.12** (POL-67). 2.1.325 fixed background sessions on a claude.ai login that used, and billed, an API key from the shell that started the supervisor. The per-profile supervisor may already be running from another shell. In S9, also test with a supervisor started from a shell that has `ANTHROPIC_API_KEY` set, and confirm that `/status` shows the claude.ai login. `external/github-CHANGELOG.md:1008`, `pages/agent-view.md:991`.

#### §13: policy watch and release blockers

- **[high] §13 release blocker (3), §3.1** (POL-57). The legal page's second condition for running Claude Code in a product: customers "may not pay for, resell, or intermediate Claude usage on their end users' behalf". Each end user authenticates with their own API key, plan credentials or third-party provider credentials and is billed directly. The brief names only the Commercial Terms requirement. The reader assesses that Monolith's design appears to satisfy the condition. Add it to release blocker (3), or as a new hard constraint next to §3.1: never pay for, resell, pool, proxy or intermediate usage. The AUP adds a ban on reselling or proxying through consumer subscriptions. `pages/legal-and-compliance.md:24,27`, `external/legal-aup.txt:145`.
- **[high] §13 release blocker (1), (2)** (POL-47). 13189465 has a "Developers" section that the brief omits:
  - anyone building a product, application or tool for others should use API-key auth (Console or a cloud provider) or offer linked billing (article 18467110, not read);
  - misrepresenting or routing apps are prohibited.

  The section does not address a tool that never authenticates and only hosts the user's own signed-in CLI, and legal:57 points the other way. v1 (§14) offers neither path. Brief changes:
  - name the paragraph in release blocker (1) and (2), next to the legal:57 carve-out;
  - ask whether a public, open-source Monolith falls under the paragraph or under the carve-out.

  `external/support-13189465.txt:35`, `external/support-13189465.html:81`, `pages/legal-and-compliance.md:24,57`, `brief-2026-11-22.md:108,545`.
- **[medium] §13 watch list** (POL-65). These pages carry billing or policy statements but are not on the watch list:
  - support 17154008, 11145838 and 11845131;
  - 18467110 (linked billing), 12429409 (usage credits) and 18467148 (Claude Platform account in a third-party app);
  - the data-usage, zero-data-retention and vs-code docs pages.

  Add them. `external/support-13189465.html:81`, `external/support-15036540.txt:30`.
- **[medium] §13 release blocker (2)** (POL-61). Contact channels:
  - the legal page's only contact link is a "contact sales" form, offered for authentication-method questions;
  - SDK branding questions also go to sales;
  - trademark permission goes to the brand contact the Consumer Terms and Trademark Guidelines name.

  Name these channels in the blocker. `pages/legal-and-compliance.md:61`, `external/legal-consumer-terms.txt:112`.

### Needs CLI or spike

- **POL-09** (§5.3, medium, needs_cli). What `claude auth status` reports when an active Anthropic profile (`%APPDATA%\Anthropic`) is the credential in use. The docs describe only `/status` showing a `Profile` row (`pages/authentication.md:306`). Settle in **S3 profiles**.
- **POL-27** (§4.2, §3.4, needs_spike; the judge recommends raising it to high because it bears on hard constraint 4). Documented signals the gate does not use yet:
  - Notifications `quota_auto_resume_stale`, `quota_auto_resume_disabled` and `quota_auto_resume_fired`; `idle_prompt` is never sent during a usage-limit wait.
  - StopFailure with `rate_limit` or `billing_error`. That a claude.ai usage-limit hit maps to `rate_limit`, and a spend-limit hit to `billing_error`, is inferred.
  - `waitingFor: dialog open` in `claude agents --json`.

  Proposed gate blocks: no `quota_auto_resume_stale` since the last UserPromptSubmit; no StopFailure with `rate_limit` or `billing_error` since then; `waitingFor` absent. The automatic-continue prompt also fires UserPromptSubmit, so it must not raise a delivery-mismatch warning.

  The spike records which hook, OSC 7501 state and `waitingFor` value appear for: the usage-limit menu, the spend-limit and `/usage-credits` menus, the survey, the transcript-share question and the mid-session managed-settings approval. Screens that raise none of these get a different gate before Phase 2. Settle in **S2 bridge** (harness or fake-claude replay), with the OSC 7501 states in **S1 ConPTY**. `pages/hooks.md:2583,2584,2598,2957,2965`, `pages/terminal-config.md:122`, `pages/agent-view.md:814`, `external/github-CHANGELOG.md:445,640,645`.

### Confirmed

- **§2 R3**: Subscription use works the way the CLI and the VS Code extension use it, with no API key; IDE usage counts toward the same plan limits (POL-03).
- **§3 header**: The Usage Policy shows "Effective Nov 12, 2026"; the previous version is 2025-09-15 (POL-10, GAP-POL-12).
- **§3.1, §13(3)**: The unmodified-binary rule matches the legal page's first condition, and the Consumer Terms forbid reverse engineering. "Never ship it" and "never bundle" are stricter than required, since preinstalling is allowed under the Commercial Terms. This matches the JetBrains model (POL-15, POL-62).
- **§3.2**:
  - The legal page forbids collecting, storing or intermediating Claude.ai credentials and session tokens, and requires Anthropic's own sign-in flow (POL-16).
  - The Consumer Terms forbid sharing credentials or making an account available to others; neither they nor the AUP have a clause on one person holding several accounts (POL-17).
  - `%APPDATA%\Anthropic`, `CLAUDE_CODE_OAUTH_TOKEN` and `claude setup-token` are correctly listed (POL-18).
- **§3.3**: The AUP and 13189465 ban routing through consumer subscriptions and misrepresenting the client; the brief's identity rules are how Monolith complies (POL-20).
- **§3.4**: PTY input that comes only from the user is human access under the Consumer Terms. The usage-limit offer to continue on API credits is a usage-limit choice that Monolith must never answer (POL-22, GAP-POL-03, GAP-POL-19).
- **§3.5**: The AUP bans multi-account coordination to get around guardrails or bans. 13189465 bans routing third-party traffic against limits. Anthropic's advice at a limit never suggests another subscription account (POL-28).
- **§3.6**: The legal page allows a plain-text statement that a product runs Claude Code, and bans the names and logos in product, feature or company names and in one's own logo (POL-29).
- **§3.7**: Bare mode never reads OAuth credentials, the keychain, `CLAUDE_CODE_OAUTH_TOKEN` or Anthropic profiles (POL-34).
- **§3.8**: Server-managed settings for Teams and Enterprise are fetched at startup and polled hourly. Setting `CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST` would override the organization's model policy, and the AUP bans bypassing product restrictions (POL-35).
- **§4.1**:
  - `-p` is "the Agent SDK via the CLI" for every output format (POL-38).
  - The June 15 pause "for now" is still current (POL-40).
  - The 15036540 callout of October 7 is current; the page was modified 2026-10-30 (POL-41).
  - `--bare` will become the default for `-p` in a future release, and no opt-out is documented (POL-49).
  - The JetBrains plugin is Anthropic's own (`com.anthropic.code.plugin`), so it shows Anthropic's architecture, not how third-party hosts are treated (POL-51).
  - The plan articles cover the terminal and IDEs and draw no line between terminal emulators (GAP-POL-18).
  - Zed Terminal Threads: dated 2026-05-20, run the native TUI, and are Zed's own claim rather than an Anthropic statement (GAP-POL-13, GAP-POL-14, GAP-POL-15). These rest on web-only sources that the cache verifier could not re-check.
- **§5.5**:
  - Data terms differ by account type. Consumer: training if opted in, retention of 5 years or 30 days. Commercial: no training unless opted in, 30 days, ZDR on Enterprise (POL-68).
  - A forked history re-sent under a Team/Enterprise login becomes the employer's Customer Content (POL-69).
  - Skills and plugins synced through claude.ai load in terminal sessions, and organization plugins load automatically from 2.1.273 (POL-73).
- **§10.1**: The user's own `-p` canary runs, including hook answers from a harness, fall within Anthropic's explicit permission. No source permits injecting keystrokes or prompts into the TUI's PTY (GAP-POL-05, GAP-POL-06).
- **§13**:
  - "Can customers offer Claude Code in their products?" still requires the Commercial Terms; whether a local desktop app counts as "your products or services" is undecided (POL-56).
  - The agent-sdk/overview login rule is unchanged (POL-60).
  - All watch-list URLs resolve, and the doc pages are listed in llms.txt (POL-64).
