// DEV ONLY. Interaction cards in the dev mocks: requests shaped as the runtime's mapper builds
// them (crates/dardanus-adapter-claude mapper), m2's history that ends with one waiting, and
// what follows an answer. Nothing here is real data; paths use placeholders.

import type { Value } from '$lib/ipc/client';
import type { InteractionOption, InteractionRequest, OptionKind } from '$lib/runtime/types';
import { fail, ok, wait, type MockArea } from './registry';
import { p, Script } from './script';
import { initScript } from './session';

const MINUTE = 60_000;

const opt = (
  id: string,
  label: string,
  kind: OptionKind,
  scope: string | null = null,
  detail: string | null = null,
  scopes: string[] = [],
): InteractionOption => ({ id, label, kind, scope, detail, scopes });

/** The rule destinations a chat card lets the user pick (the CLI's suggestion first). */
const pickable = (first: string): string[] => [
  first,
  ...['session', 'localSettings', 'projectSettings', 'userSettings'].filter((d) => d !== first),
];

/** An "allow" rule suggestion as the CLI sends it (the option's `detail`). */
const ruleSuggestion = (toolName: string, ruleContent: string, destination: string): string =>
  JSON.stringify({ type: 'addRules', rules: [{ toolName, ruleContent }], behavior: 'allow', destination });

function request(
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

const common = { hookEvent: 'PermissionRequest', cwd: 'C:\\src\\dardanus', permissionMode: 'default' };

export function permissionCard(sessionId: string, now: number): InteractionRequest {
  return request(
    'mr-bash',
    sessionId,
    { type: 'permission' },
    'Bash',
    {
      ...common,
      toolName: 'Bash',
      toolInput: {
        command: 'cargo test -p dardanus-bridge -- --nocapture',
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
      toolInput: {
        file_path: 'C:\\src\\dardanus\\crates\\dardanus-pty\\src\\session.rs',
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
      toolInput: {
        file_path: 'C:\\src\\dardanus\\docs\\research\\pty-notes.md',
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
          type: 'string',
          enum: ['WebGL', 'DOM'],
          title: questions[0]?.question ?? '',
          description: 'Renderer',
          'x-optionDescriptions': questions[0]?.options.map((o) => o.description) ?? [],
        },
        q1: {
          type: 'array',
          items: { type: 'string', enum: ['cargo test', 'svelte-check', 'vitest'] },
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
          enum: ['dardanus', 'loontail-launcher'],
          enumNames: ['dardanus (this project)', 'loontail-launcher'],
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
  s.thinking('The hook responses are built in crates/dardanus-bridge/src/respond.rs.', 2400);
  s.tool('Read', 'read', { file_path: p('crates/dardanus-bridge/src/respond.rs') }, '…');
  s.tool('Read', 'read', { file_path: p('plugins/claude-bridge/hooks/hooks.json') }, '…');
  s.text('The responses match the documented shapes. I’ll run the bridge tests to be sure.');
  if (request) {
    if (request.kind.type === 'permission') {
      const input = (request.payload as Record<string, Value>).toolInput as Record<string, Value>;
      const name = String((request.payload as Record<string, Value>).toolName);
      const kind = name === 'Bash' ? 'bash' : name === 'Write' ? 'write' : name === 'Read' ? 'read' : 'edit';
      s.tool(name, kind, input, null);
    }
    s.card(request);
    s.status('needsYou', 10);
  } else s.turn(6_400, 820, 260, 18_000, 0.04).status('idle');
  return s;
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
    'cards-closed': 'm2 has three cards closed in each read-only way',
    'card-session-ended':
      'm2 has a card closed because its process ended (an answer that came too late, BT-16)',
  },
  seed: (world) => {
    const f = world.flags;
    const now = world.now;
    const m2 = world.session(world.chat('m2'));
    const card = f.has('card-permission')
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
                  : null;
    // A card that has waited a minute (its turn started then), not an hour.
    m2.lastTs = now - 120_000;
    m2.record(initScript('m2', !f.has('no-catalog')));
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
        s.emit('interactionAnswered', { requestId, optionId: answer.optionId });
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
