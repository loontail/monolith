// DEV ONLY. Interaction cards in the dev mocks: requests shaped as the runtime's mapper builds
// them (crates/monolith-adapter-claude mapper), m2's history that ends with one waiting, and
// what follows an answer. Nothing here is real data; paths use placeholders.

import type { Value } from '$lib/ipc/client';
import { folderSuggestion, ruleText, suggestedMode } from '$lib/cards/model';
import { questionsOf } from '$lib/cards/question';
import type {
  InteractionAnswer,
  InteractionOption,
  InteractionRequest,
  OptionKind,
} from '$lib/runtime/types';
import { fail, later, ok, wait, type MockArea } from './registry';
import { p, Script } from './script';
import { initScript } from './session';

const MINUTE = 60_000;

export const opt = (
  id: string,
  label: string,
  kind: OptionKind,
  scope: string | null = null,
  detail: string | null = null,
  scopes: string[] = [],
): InteractionOption => ({ id, label, kind, scope, detail, scopes });

/** The rule destinations a chat card lets the user pick (the CLI's suggestion first). */
export const pickable = (first: string): string[] => [
  first,
  ...['session', 'localSettings', 'projectSettings', 'userSettings'].filter((d) => d !== first),
];

/** An "allow" rule suggestion as the CLI sends it (the option's `detail`). */
export const ruleSuggestion = (toolName: string, ruleContent: string, destination: string): string =>
  JSON.stringify({ type: 'addRules', rules: [{ toolName, ruleContent }], behavior: 'allow', destination });

export function request(
  id: string,
  sessionId: string,
  kind: InteractionRequest['kind'],
  title: string,
  payload: Value,
  options: InteractionOption[],
  form: Value | null,
  expiresAt: number | null,
): InteractionRequest {
  return { id, sessionId, itemId: null, kind, title, payload, options, form, expiresAt };
}

const common = { hookEvent: 'PermissionRequest', cwd: 'C:\\src\\monolith', permissionMode: 'default' };

export function permissionCard(sessionId: string, now: number): InteractionRequest {
  return request(
    'mr-bash',
    sessionId,
    { type: 'permission' },
    'Bash',
    {
      ...common,
      toolName: 'Bash',
      toolKind: 'bash',
      toolInput: {
        command: 'cargo test -p monolith-bridge -- --nocapture',
        description: 'Run the bridge tests',
      },
      permissionSuggestions: [],
      route: 'canUseTool',
      decisionReason: 'No allow rule matches Bash(cargo test:*)',
      decisionReasonType: 'rule',
    },
    [
      opt('allow-once', 'Allow once', 'allowOnce'),
      // The CLI suggested this project; the card lets the user pick another scope.
      opt(
        'always-0',
        'Always allow Bash(cargo test:*) in this project (for you)',
        'allowAlways',
        'localSettings',
        ruleSuggestion('Bash', 'cargo test:*', 'localSettings'),
        pickable('localSettings'),
      ),
      opt('deny', 'Deny', 'deny'),
    ],
    null,
    now + 9 * MINUTE + 41_000,
  );
}

export function editCard(sessionId: string, now: number): InteractionRequest {
  return request(
    'mr-edit',
    sessionId,
    { type: 'permission' },
    'Edit',
    {
      ...common,
      toolName: 'Edit',
      toolKind: 'edit',
      toolInput: {
        file_path: 'C:\\src\\monolith\\crates\\monolith-pty\\src\\session.rs',
        old_string: [
          'pub fn resize(&self, cols: u16, rows: u16) -> Result<()> {',
          '    let size = COORD { X: cols as i16, Y: rows as i16 };',
          '    unsafe { ResizePseudoConsole(self.handle, size) }?;',
          '    Ok(())',
          '}',
        ].join('\n'),
        new_string: [
          'pub fn resize(&self, cols: u16, rows: u16) -> Result<()> {',
          '    let cols = cols.clamp(2, MAX_COLS);',
          '    let rows = rows.clamp(1, MAX_ROWS);',
          '    let size = COORD { X: cols as i16, Y: rows as i16 };',
          '    unsafe { ResizePseudoConsole(self.handle, size) }?;',
          '    self.size.store(pack(cols, rows), Ordering::Relaxed);',
          '    Ok(())',
          '}',
        ].join('\n'),
      },
      permissionSuggestions: [],
    },
    [
      opt('allow-once', 'Allow once', 'allowOnce'),
      opt('always-0', 'Allow, and switch to Accept edits for this chat', 'allowSession', 'session'),
      opt('deny', 'Deny', 'deny'),
    ],
    null,
    now + 10 * MINUTE,
  );
}

/** The user's real first card: a Read outside the working folders, a session-only rule. */
export function readCard(sessionId: string, now: number): InteractionRequest {
  return request(
    'mr-read',
    sessionId,
    { type: 'permission' },
    'Read',
    {
      ...common,
      toolName: 'Read',
      toolKind: 'read',
      toolInput: { file_path: 'C:\\Users\\<user>\\notes\\release-plan.md' },
      permissionSuggestions: [],
      route: 'canUseTool',
      decisionReason: 'Path is outside allowed working directories',
      decisionReasonType: 'workingDir',
    },
    [
      opt('allow-once', 'Allow once', 'allowOnce'),
      opt(
        'always-0',
        'Allow Read(//c/Users/<user>/notes/**) for this chat',
        'allowSession',
        'session',
        ruleSuggestion('Read', '//c/Users/<user>/notes/**', 'session'),
        pickable('session'),
      ),
      opt('deny', 'Deny', 'deny'),
    ],
    null,
    now + 59 * MINUTE,
  );
}

export function writeCard(sessionId: string, now: number): InteractionRequest {
  return request(
    'mr-write',
    sessionId,
    { type: 'permission' },
    'Write',
    {
      ...common,
      toolName: 'Write',
      toolKind: 'write',
      toolInput: {
        file_path: 'C:\\src\\monolith\\docs\\research\\pty-notes.md',
        content: '# PTY notes\n\n- Resize is clamped to 1000 × 500.\n- The ring keeps 2 MiB per session.\n',
      },
      permissionSuggestions: [],
    },
    [opt('allow-once', 'Allow once', 'allowOnce'), opt('deny', 'Deny', 'deny')],
    null,
    now + 10 * MINUTE,
  );
}

export function questionCard(sessionId: string, now: number): InteractionRequest {
  const questions = [
    {
      question: 'Which renderer should the terminal use by default?',
      header: 'Renderer',
      multiSelect: false,
      options: [
        { label: 'WebGL', description: 'Fastest; falls back to DOM when the GPU context is lost.' },
        { label: 'DOM', description: 'Slower with floods, but works everywhere.' },
      ],
    },
    {
      question: 'Which checks should run before each commit?',
      header: 'Checks',
      multiSelect: true,
      options: [
        { label: 'cargo test', description: '' },
        { label: 'svelte-check', description: '' },
        { label: 'vitest', description: '' },
      ],
    },
  ];
  // The form of a question on the stdio host: a label or the user's own words (V1).
  const ownWords = { type: 'string', minLength: 1, maxLength: 4000 };
  return request(
    'mr-question',
    sessionId,
    { type: 'question' },
    'AskUserQuestion',
    { ...common, toolName: 'AskUserQuestion', toolInput: { questions }, permissionSuggestions: [] },
    [opt('submit', 'Submit answers', 'allowOnce'), opt('decline', 'Decline', 'deny')],
    {
      type: 'object',
      properties: {
        q0: {
          anyOf: [{ type: 'string', enum: ['WebGL', 'DOM'] }, ownWords],
          title: questions[0]?.question ?? '',
          description: 'Renderer',
          'x-optionDescriptions': questions[0]?.options.map((o) => o.description) ?? [],
        },
        q1: {
          type: 'array',
          items: { anyOf: [{ type: 'string', enum: ['cargo test', 'svelte-check', 'vitest'] }, ownWords] },
          uniqueItems: true,
          minItems: 1,
          title: questions[1]?.question ?? '',
          description: 'Checks',
          'x-optionDescriptions': ['', '', ''],
        },
      },
      required: ['q0', 'q1'],
      additionalProperties: false,
    },
    now + 10 * MINUTE,
  );
}

export const PLAN = [
  '# Plan: terminal re-attach after a UI reload',
  '',
  'The view lists the running terminals and attaches to each one **before** the chat list',
  'renders, so the scrollback is back on the first frame.',
  '',
  '## Steps',
  '',
  '1. Call `terminals_list` at startup and keep the session terminals.',
  '2. `terminal_attach` each one; the ring replays up to *2 MiB*.',
  '3. Drop xterm.js query answers while the replay is parsed.',
  '',
  '- [x] Ring buffer in the desktop crate',
  '- [ ] Replay flag in the channel',
  '',
  '```rust',
  'let info = terminals.attach(id, on_output, on_events)?;',
  '```',
  '',
  '> Raw HTML stays text: <script>alert(1)</script> and <b>bold</b>.',
  '',
  'Images are not loaded: ![diagram](https://example.com/diagram.png)',
  '',
  'See the [design notes](https://example.com/notes) and a [bad link](javascript:alert(1)).',
  '',
  '| Step | Owner |',
  '|---|---|',
  '| Ring | runtime |',
  '| View | UI |',
].join('\n');

export function planCard(sessionId: string, now: number): InteractionRequest {
  return request(
    'mr-plan',
    sessionId,
    { type: 'planApproval' },
    'ExitPlanMode',
    { ...common, toolName: 'ExitPlanMode', toolInput: { plan: PLAN }, permissionSuggestions: [] },
    [
      opt('approve', 'Approve', 'allowOnce', null, 'Leaves plan mode for the mode that was active before it'),
      opt('approve-mode-0', 'Approve and accept edits', 'allowSession', 'session'),
      opt(
        'keep-planning',
        'Keep planning',
        'deny',
        null,
        'Sends your feedback to Claude and stays in plan mode',
      ),
    ],
    null,
    now + 10 * MINUTE,
  );
}

export function elicitationCard(sessionId: string, now: number): InteractionRequest {
  return request(
    'mr-elicit',
    sessionId,
    { type: 'elicitation' },
    'issue-tracker',
    {
      hookEvent: 'Elicitation',
      mcpServerName: 'issue-tracker',
      message: 'Where should the new issue go?',
      mode: 'form',
    },
    [
      opt('accept', 'Submit', 'allowOnce'),
      opt('decline', 'Decline', 'deny'),
      opt('cancel', 'Cancel', 'cancel'),
    ],
    {
      type: 'object',
      properties: {
        repo: {
          type: 'string',
          title: 'Repository',
          enum: ['monolith', 'loontail-launcher'],
          enumNames: ['monolith (this project)', 'loontail-launcher'],
        },
        title: { type: 'string', title: 'Issue title', maxLength: 120 },
        labels: { type: 'array', title: 'Labels', items: { type: 'string', enum: ['bug', 'ui', 'docs'] } },
        priority: {
          type: 'integer',
          title: 'Priority',
          description: '1 is the highest.',
          minimum: 1,
          maximum: 5,
        },
        notify: { type: 'boolean', title: 'Notify watchers' },
      },
      required: ['repo', 'title'],
    },
    now + 10 * MINUTE,
  );
}

/**
 * An elicitation on the chat's own channel (W3-07, the `elicitation` control request): a
 * URL-mode one with the server's permission display copy.
 */
export function elicitationUrlCard(sessionId: string, now: number, id = 'mr-elicit-url'): InteractionRequest {
  return request(
    id,
    sessionId,
    { type: 'elicitation' },
    'issue-tracker',
    {
      route: 'elicitation',
      mcpServerName: 'issue-tracker',
      message: 'Sign in to the issue tracker so Claude can file the bug.',
      mode: 'url',
      url: 'https://tracker.example.com/oauth/connect?state=mock-state',
      elicitationId: `${id}-elicitation`,
      displayTitle: 'Connect your tracker account',
      displayName: 'Issue Tracker',
      description:
        'Opens the tracker’s sign-in page in your browser; come back here when it says you are done.',
      declinedWhenUnanswered: true,
    },
    [
      opt(
        'open-url',
        'Open in browser',
        'custom',
        null,
        'Opens the address in the system browser, then continues',
      ),
      opt('decline', 'Decline', 'deny'),
      opt('cancel', 'Cancel', 'cancel'),
    ],
    null,
    now + 55 * MINUTE,
  );
}

/** A form elicitation on the chat's own channel, its fields in the server's order (W3-07). */
export function elicitationFormCard(
  sessionId: string,
  now: number,
  id = 'mr-elicit-form',
): InteractionRequest {
  return request(
    id,
    sessionId,
    { type: 'elicitation' },
    'issue-tracker',
    {
      route: 'elicitation',
      mcpServerName: 'issue-tracker',
      message: 'Describe the bug to file.',
      mode: 'form',
      // The schema's keys arrive sorted; the server listed them in this order.
      propertyOrder: ['title', 'severity', 'area'],
      declinedWhenUnanswered: true,
    },
    [
      opt('accept', 'Submit', 'allowOnce'),
      opt('decline', 'Decline', 'deny'),
      opt('cancel', 'Cancel', 'cancel'),
    ],
    {
      type: 'object',
      properties: {
        area: { type: 'string', title: 'Area', enum: ['bridge', 'ui', 'docs'] },
        severity: { type: 'string', title: 'Severity', enum: ['low', 'high'] },
        title: { type: 'string', title: 'Title', maxLength: 120 },
      },
      required: ['title'],
    },
    now + 55 * MINUTE,
  );
}

/** A Bash call an ask rule of the project's shared settings stops (P23: the rule is named). */
export function ruleCard(sessionId: string, now: number): InteractionRequest {
  return request(
    'mr-rule',
    sessionId,
    { type: 'permission' },
    'Bash',
    {
      ...common,
      toolName: 'Bash',
      toolKind: 'bash',
      toolInput: {
        command: 'cargo publish -p monolith-bridge --dry-run',
        description: 'Check the crate packages',
      },
      permissionSuggestions: [],
      route: 'canUseTool',
      displayTitle: 'Claude wants to run cargo publish -p monolith-bridge --dry-run',
      displayName: 'Bash command',
      description: 'Packages the crate without uploading it',
      decisionReason: "Permission rule 'Bash(cargo publish:*)' from project settings requires approval",
      decisionReasonType: 'rule',
      matchedAskRule: { source: 'projectSettings', toolName: 'Bash', ruleContent: 'cargo publish:*' },
      requiresUserInteraction: false,
      defaultToNo: false,
    },
    [opt('allow-once', 'Allow once', 'allowOnce'), opt('deny', 'Deny', 'deny')],
    null,
    now + 9 * MINUTE + 41_000,
  );
}

/** `requires_user_interaction`: the runtime left out the session and always options. */
export function interactionCard(sessionId: string, now: number): InteractionRequest {
  return request(
    'mr-interact',
    sessionId,
    { type: 'permission' },
    'Bash',
    {
      ...common,
      toolName: 'Bash',
      toolKind: 'bash',
      toolInput: {
        command: 'git push --force-with-lease origin main',
        description: 'Publish the rebased branch',
      },
      permissionSuggestions: [],
      route: 'canUseTool',
      displayTitle: 'Claude wants to run git push --force-with-lease origin main',
      decisionReason: 'Pushing rewrites the branch on the remote',
      decisionReasonType: 'safetyCheck',
      requiresUserInteraction: true,
      defaultToNo: false,
    },
    [opt('allow-once', 'Allow once', 'allowOnce'), opt('deny', 'Deny', 'deny')],
    null,
    now + 8 * MINUTE + 12_000,
  );
}

/** A command with a right-to-left override and an isolate (Trojan Source, BT-06). */
export function hiddenCard(sessionId: string, now: number): InteractionRequest {
  return request(
    'mr-hidden',
    sessionId,
    { type: 'permission' },
    'Bash',
    {
      ...common,
      toolName: 'Bash',
      toolKind: 'bash',
      toolInput: {
        command: 'echo "build ok" # \u202e } ;rm -rf ./build \u2066',
        description: 'Print a status line',
      },
      permissionSuggestions: [],
      route: 'canUseTool',
      decisionReason: 'This command requires approval',
      decisionReasonType: 'other',
      hiddenCharacters: true,
      defaultToNo: false,
      requiresUserInteraction: false,
    },
    [
      opt('allow-once', 'Allow once', 'allowOnce'),
      opt(
        'always-0',
        'Allow Bash(echo:*) for this chat',
        'allowSession',
        'session',
        ruleSuggestion('Bash', 'echo:*', 'session'),
        pickable('session'),
      ),
      opt('deny', 'Deny', 'deny'),
    ],
    null,
    now + 30 * MINUTE,
  );
}

/** A Write of a generated 5000-line file (CU-21). */
export function bigWriteCard(sessionId: string, now: number): InteractionRequest {
  const content = Array.from(
    { length: 5000 },
    (_, i) =>
      `  { "id": ${i + 1}, "name": "fixture-${String(i + 1).padStart(4, '0')}", "ok": ${i % 7 !== 0} },`,
  ).join('\n');
  return request(
    'mr-bigwrite',
    sessionId,
    { type: 'permission' },
    'Write',
    {
      ...common,
      toolName: 'Write',
      toolKind: 'write',
      toolInput: { file_path: 'C:\\src\\monolith\\fixtures\\claude\\big\\records.json', content },
      permissionSuggestions: [],
      route: 'canUseTool',
      decisionReason: 'Writing files needs approval in Manual mode',
      decisionReasonType: 'mode',
    },
    [opt('allow-once', 'Allow once', 'allowOnce'), opt('deny', 'Deny', 'deny')],
    null,
    now + 40 * MINUTE,
  );
}

/** An Edit that replaces 5000 lines with 5000 others (CU-21: 25M line pairs, never compared). */
export function hugeEditCard(sessionId: string, now: number): InteractionRequest {
  const lines = (tag: string) =>
    Array.from(
      { length: 5000 },
      (_, i) => `const ${tag}${i} = load("${tag}-${i}"); // ${'·'.repeat(i % 30)}`,
    ).join('\n');
  return request(
    'mr-hugeedit',
    sessionId,
    { type: 'permission' },
    'Edit',
    {
      ...common,
      toolName: 'Edit',
      toolKind: 'edit',
      toolInput: {
        file_path: 'C:\\src\\monolith\\crates\\monolith-store\\src\\generated.rs',
        old_string: lines('old'),
        new_string: lines('new'),
      },
      permissionSuggestions: [],
      route: 'canUseTool',
      decisionReason: 'Edits need approval in Manual mode',
      decisionReasonType: 'mode',
    },
    [opt('allow-once', 'Allow once', 'allowOnce'), opt('deny', 'Deny', 'deny')],
    null,
    now + 40 * MINUTE,
  );
}

/** A Read outside the working folders: the CLI also suggests adding the folder (B10). */
export function folderCard(sessionId: string, now: number): InteractionRequest {
  const dir = 'C:\\src\\shared-fixtures';
  const file = `${dir}\\README.md`;
  const addDirs = JSON.stringify({ type: 'addDirectories', directories: [dir], destination: 'session' });
  return request(
    'mr-folder',
    sessionId,
    { type: 'permission' },
    'Read',
    {
      ...common,
      toolName: 'Read',
      toolKind: 'read',
      toolInput: { file_path: file },
      permissionSuggestions: [],
      route: 'canUseTool',
      displayTitle: 'Claude wants to read README.md',
      displayName: 'Read file',
      decisionReason: 'Path is outside allowed working directories',
      decisionReasonType: 'workingDir',
      blockedPath: file,
    },
    [
      opt('allow-once', 'Allow once', 'allowOnce'),
      opt(
        'always-0',
        'Allow Read(//c/src/shared-fixtures/**) for this chat',
        'allowSession',
        'session',
        ruleSuggestion('Read', '//c/src/shared-fixtures/**', 'session'),
        pickable('session'),
      ),
      opt('always-1', 'Allow, and add this folder to the chat', 'allowSession', 'session', addDirs),
      opt('deny', 'Deny', 'deny'),
    ],
    null,
    now + 50 * MINUTE,
  );
}

/** A Read from an Explore subagent (G12: the card names the agent). */
export function subagentCard(sessionId: string, now: number): InteractionRequest {
  return request(
    'mr-sub',
    sessionId,
    { type: 'permission' },
    'Read',
    {
      ...common,
      toolName: 'Read',
      toolKind: 'read',
      toolInput: { file_path: 'C:\\src\\monolith\\.env.example' },
      permissionSuggestions: [],
      route: 'canUseTool',
      displayTitle: 'Claude wants to read .env.example',
      decisionReason: "Permission rule 'Read(./.env*)' from your settings requires approval",
      decisionReasonType: 'rule',
      matchedAskRule: { source: 'userSettings', toolName: 'Read', ruleContent: './.env*' },
      agentId: 'a3f1c09e5b2d4c71',
    },
    [opt('allow-once', 'Allow once', 'allowOnce'), opt('deny', 'Deny', 'deny')],
    null,
    now + 45 * MINUTE,
  );
}

/** An earlier turn of m2: a plan asked for and approved (it stays in the Plan tab). */
export function approvedPlan(sessionId: string, now: number): Script {
  const s = new Script(`${sessionId}-plan`);
  s.user('Plan the terminal re-attach after a UI reload first.');
  const planId = s.tool('ExitPlanMode', 'plan', { plan: PLAN }, null);
  const asked = planCard(sessionId, now);
  s.card({
    ...asked,
    id: 'mr-plan-done',
    payload: { ...(asked.payload as Record<string, Value>), toolUseId: planId },
  });
  s.answered('mr-plan-done', 'approve', 900);
  s.add(
    'toolCallFinished',
    { toolUseId: planId, result: { text: 'User has approved your plan.', truncated: false, bytes: 28 } },
    100,
  );
  s.text('Approved. I’ll start with the ring buffer.');
  s.turn(9_100, 1200, 420, 22_000, 0.05);
  return s;
}

/** Three cards that closed in each read-only way. */
export function closedCards(sessionId: string, now: number): InteractionRequest[] {
  const a = permissionCard(sessionId, now);
  const b = writeCard(sessionId, now);
  const c = editCard(sessionId, now);
  return [
    { ...a, id: 'mr-closed-1' },
    { ...b, id: 'mr-closed-2' },
    { ...c, id: 'mr-closed-3' },
  ];
}

/** A short history that ends with a card waiting (m2). */
export function cardHistory(id: string, request: InteractionRequest | null): Script {
  const s = new Script(id);
  s.status('idle', 0);
  s.user("Review the bridge plugin's hook responses and run its tests.");
  s.status('working');
  s.thinking('The hook responses are built in crates/monolith-bridge/src/respond.rs.', 2400);
  s.tool('Read', 'read', { file_path: p('crates/monolith-bridge/src/respond.rs') }, '…');
  s.tool('Read', 'read', { file_path: p('plugins/claude-bridge/hooks/hooks.json') }, '…');
  s.text('The responses match the documented shapes. I’ll run the bridge tests to be sure.');
  if (request) {
    const payload = request.payload as Record<string, Value>;
    let toolUseId: string | null = null;
    if (request.kind.type === 'permission') {
      const input = payload.toolInput as Record<string, Value>;
      const name = String(payload.toolName);
      const kind = name === 'Bash' ? 'bash' : name === 'Write' ? 'write' : name === 'Read' ? 'read' : 'edit';
      if (payload.agentId)
        // The call runs in a subagent (its card still shows at the top level).
        s.subagent(
          'Explore',
          'Find where the settings are read',
          (parent) => {
            s.tool(
              'Grep',
              'search',
              { pattern: 'dotenv', path: p('crates') },
              'crates/monolith-store/src/lib.rs',
              {
                parent,
              },
            );
            toolUseId = s.tool(name, kind, input, null, { parent });
          },
          null,
        );
      else toolUseId = s.tool(name, kind, input, null);
    }
    s.card(toolUseId ? { ...request, payload: { ...payload, toolUseId } } : request);
    s.status('needsYou', 10);
  } else s.turn(6_400, 820, 260, 18_000, 0.04).status('idle');
  return s;
}

/**
 * What the runtime stores with an answer (crates/monolith-adapter-claude mapper `answer_record`,
 * chat.md 6.1): how it was answered, never what was typed into a server's form.
 */
export function mockRecord(asked: InteractionRequest, answer: InteractionAnswer): Value {
  const option = asked.options.find((o) => o.id === answer.optionId) ?? null;
  const note = answer.message?.trim() || null;
  switch (asked.kind.type) {
    case 'question': {
      const values = (answer.formValues ?? {}) as Record<string, Value>;
      const submitted = option?.kind === 'allowOnce';
      const answers = questionsOf(asked).map((q) => {
        const v = submitted ? values[q.key] : undefined;
        const chosen = (Array.isArray(v) ? v : typeof v === 'string' ? [v] : []).filter(
          (c): c is string => typeof c === 'string',
        );
        return {
          question: q.text,
          header: q.header,
          chosen: chosen.map((text) => ({ text, own: !q.choices.some((c) => c.value === text) })),
        };
      });
      return {
        kind: 'question',
        answers,
        skipped: answers.every((a) => a.chosen.length === 0),
        note: submitted ? null : note,
      };
    }
    case 'planApproval': {
      const approved = option !== null && option.kind !== 'deny';
      const mode = option ? suggestedMode(option) : null;
      return { kind: 'plan', approved, mode, note: approved ? null : note };
    }
    case 'elicitation': {
      const outcome =
        option?.id === 'accept'
          ? 'accepted'
          : option?.id === 'open-url'
            ? 'opened'
            : option?.id === 'decline'
              ? 'declined'
              : 'cancelled';
      return { kind: 'elicitation', outcome, server: asked.title };
    }
    default: {
      const deny = option === null || option.kind === 'deny';
      const always = option?.kind === 'allowAlways' || option?.kind === 'allowSession';
      const scope = always ? (answer.destination ?? option?.scope ?? null) : null;
      const folders = option ? folderSuggestion(option) : null;
      return {
        kind: 'permission',
        outcome: deny
          ? 'deny'
          : always
            ? scope === 'session'
              ? 'allowSession'
              : 'allowAlways'
            : 'allowOnce',
        rule: always && option ? (ruleText(option.detail) ?? folders?.join(', ') ?? null) : null,
        mode: always && option ? suggestedMode(option) : null,
        scope,
        note: deny ? note : null,
      };
    }
  }
}

export const cards: MockArea = {
  flags: {
    'card-permission': 'm2 waits on a Bash permission card',
    'card-read': 'm2 waits on a Read outside the folders with a session-only rule (the scope picker)',
    'card-edit': 'm2 waits on an Edit card',
    'card-write': 'm2 waits on a Write card',
    'card-question': 'm2 waits on a question card (with card-permission: both, stacked)',
    'card-plan': 'm2 waits on a plan card',
    'card-elicitation': 'm2 waits on an MCP input request',
    'card-elicitation-stdio':
      'm2 waits on a URL-mode MCP request from its own channel (W3-07); before it: a form one answered, a URL one confirmed, one completed while open',
    'cards-closed': 'm2 has three cards closed in each read-only way',
    'card-rule': 'm2 waits on a Bash card an ask rule of the project settings raised (P23)',
    'card-interaction': 'm2 waits on a card that requires the user’s own interaction',
    'card-hidden': 'm2 waits on a Bash card with a right-to-left override (BT-06)',
    'card-write-big': 'm2 waits on a 5000-line Write (CU-21)',
    'card-edit-huge': 'm2 waits on an Edit of 5000 lines into 5000 others (CU-21)',
    'card-folder': 'm2 waits on a Read outside the folders that can add the folder to the chat (B10)',
    'card-subagent': 'm2 waits on a Read from an Explore subagent (G12)',
    'plan-approved': 'm2 approved a plan earlier in the chat (the Plan tab)',
    folders: 'm2 has two folders added to the chat',
    'card-session-ended':
      'm2 has a card closed because its process ended (an answer that came too late, BT-16)',
  },
  seed: (world) => {
    const f = world.flags;
    const now = world.now;
    const m2 = world.session(world.chat('m2'));
    const extra: [string, (sessionId: string, now: number) => InteractionRequest][] = [
      ['card-rule', ruleCard],
      ['card-interaction', interactionCard],
      ['card-hidden', hiddenCard],
      ['card-write-big', bigWriteCard],
      ['card-edit-huge', hugeEditCard],
      ['card-folder', folderCard],
      ['card-subagent', subagentCard],
    ];
    const special = extra.find(([flag]) => f.has(flag));
    const card = special
      ? special[1]('m2', now)
      : f.has('card-permission')
        ? permissionCard('m2', now)
        : f.has('card-read')
          ? readCard('m2', now)
          : f.has('card-edit')
            ? editCard('m2', now)
            : f.has('card-write')
              ? writeCard('m2', now)
              : f.has('card-question')
                ? questionCard('m2', now)
                : f.has('card-plan')
                  ? planCard('m2', now)
                  : f.has('card-elicitation')
                    ? elicitationCard('m2', now)
                    : f.has('card-elicitation-stdio')
                      ? elicitationUrlCard('m2', now)
                      : null;
    // A card that has waited a minute (its turn started then), not an hour.
    m2.lastTs = now - 120_000;
    m2.record(initScript('m2', !f.has('no-catalog')));
    if (f.has('plan-approved')) m2.record(approvedPlan('m2', now));
    if (f.has('folders'))
      m2.options = { ...m2.options, addDirs: ['C:\\src\\shared-fixtures', 'D:\\data\\samples'] };
    if (f.has('card-elicitation-stdio')) {
      // Earlier requests of the same server: answered, confirmed, and one the server
      // confirmed while it was still open (`completed`).
      const before = new Script('m2-elicit');
      const form = elicitationFormCard('m2', now, 'mr-elicit-form-done');
      const url = elicitationUrlCard('m2', now, 'mr-elicit-url-done');
      const early = elicitationUrlCard('m2', now, 'mr-elicit-url-early');
      before.card(form).answered(form.id, 'accept', 400);
      before.card(url).answered(url.id, 'open-url', 400);
      before.add(
        'elicitationCompleted',
        { mcpServerName: 'issue-tracker', elicitationId: `${url.id}-elicitation` },
        900,
      );
      before.card(early).add('interactionClosed', { requestId: early.id, reason: 'completed' }, 600);
      m2.record(before);
    }
    m2.record(cardHistory('m2', card));
    if (card && f.has('card-question') && f.has('card-permission'))
      m2.record(new Script('m2-more').card(questionCard('m2', now)));
    if (f.has('cards-closed')) {
      const closed = new Script('m2-closed');
      const [a, b, c] = closedCards('m2', now);
      if (a && b && c) {
        closed.card(a).answered(a.id, 'allow-once', 400);
        closed.card(b).add('interactionClosed', { requestId: b.id, reason: 'expired' }, 400);
        closed.card(c).add('interactionClosed', { requestId: c.id, reason: 'closed' }, 400);
      }
      m2.record(closed);
    }
    if (f.has('card-session-ended')) {
      const ended = new Script('m2-ended');
      const card = permissionCard('m2', now);
      ended.card(card).add('interactionClosed', { requestId: card.id, reason: 'sessionEnded' }, 400);
      ended.add('processExited', { exitCode: 0, stopRequested: false, idleExit: false }, 50);
      ended.status('exited', 10);
      m2.record(ended);
    }
    m2.running = !f.has('card-session-ended');
  },
  runtime: (world) => ({
    interactions: {
      open: async (sessionId) =>
        ok(
          [...world.sessions.values()]
            .filter((s) => sessionId === null || s.chat.id === sessionId)
            .flatMap((s) => s.cards),
        ),
      answer: async (requestId, answer) => {
        const s = [...world.sessions.values()].find((x) => x.cards.some((c) => c.id === requestId));
        if (!s) return fail('notOpen', 'The request is no longer open.');
        await wait(250);
        const asked = s.cards.find((c) => c.id === requestId);
        const option = asked?.options.find((o) => o.id === answer.optionId);
        s.emit('interactionAnswered', {
          requestId,
          optionId: answer.optionId,
          record: asked ? mockRecord(asked, answer) : null,
        });
        const payload = (asked?.payload ?? null) as Record<string, Value> | null;
        if (answer.optionId === 'open-url' && payload?.route === 'elicitation' && payload.elicitationId)
          // The user finishes in the browser; the server confirms (system/elicitation_complete).
          later(2_500, () =>
            s.emit('elicitationCompleted', {
              mcpServerName: payload.mcpServerName ?? null,
              elicitationId: payload.elicitationId ?? null,
            }),
          );
        const added = option ? folderSuggestion(option) : null;
        if (added) {
          // As the runtime does once the answer was written (W2-06): the whole list.
          const folders = [...new Set([...(s.options.addDirs ?? []), ...added])];
          s.options = { ...s.options, addDirs: folders };
          s.emit('foldersChanged', { folders });
        }
        if (s.cards.length === 0) {
          s.emit('statusChanged', { state: 'working' });
          const allowed = answer.optionId !== null && !/deny|decline|keep/u.test(answer.optionId);
          const rest = new Script(`${s.chat.id}-after`);
          // As in the real chat: the approved tool ends at once, then the model is quiet for
          // a few seconds before it thinks (the Working row shows meanwhile).
          const running = [...s.events]
            .reverse()
            .find(
              (e) =>
                e.kind.type === 'toolCallStarted' ||
                (e.kind as { value?: string }).value === 'toolCallStarted',
            );
          const toolUseId = (running?.payload as Record<string, Value> | null)?.toolUseId ?? null;
          if (toolUseId && allowed)
            rest.add(
              'toolCallFinished',
              {
                toolUseId,
                result: { text: 'test result: ok. 41 passed; 0 failed', truncated: false, bytes: 37 },
                durationMs: 2100,
              },
              250,
            );
          else if (toolUseId) rest.add('toolCallFailed', { toolUseId, error: 'Denied by the user' }, 100);
          rest.thinkingLive('', 2400, 420, 3200);
          if (allowed) rest.text('Allowed. The tests pass: **41 passed**, none failed.', { stream: true });
          else rest.text('Understood — I won’t run it. Tell me what to do instead.', { stream: true });
          rest.turn(5_200, 300, 120, 8_000, 0.02).status('idle', 20);
          s.play(rest);
        }
        return ok(null);
      },
    },
  }),
};
