// DEV ONLY. Sample requests, profiles and chats for the dev mocks (scripts/ui-snapshot.mjs).
// Nothing here is real data; paths use placeholders.

import type { Profile_Serialize } from '$lib/ipc/bindings';
import type { ProjectItem, SessionListItem, SessionStatus, Value } from '$lib/ipc/client';
import type {
  InteractionOption,
  InteractionRequest,
  OptionKind,
  ProfileView,
  SignInState,
} from '$lib/runtime/types';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

export function mockProfile(
  id: string,
  label: string,
  color: string,
  pinned: boolean,
  now: number,
): Profile_Serialize {
  return {
    id,
    providerId: 'claude',
    label,
    color,
    homeDir:
      id === 'default' ? null : `C:\\Users\\<user>\\AppData\\Local\\Dardanus-dev\\profiles\\${id}\\claude`,
    envAllowlist: [],
    identityPin: pinned
      ? {
          authMethod: 'claude.ai',
          configDirectory: `C:\\Users\\<user>\\AppData\\Local\\Dardanus-dev\\profiles\\${id}\\claude`,
          organizationId: null,
          emailHash: null,
          pinnedAt: now - 3 * DAY,
        }
      : null,
    policyFlags: {
      managedKeys: [],
      noSideloadFlags: false,
      noMods: false,
      noHttpHooks: false,
      terminalOnly: false,
      noOtel: false,
      noBypass: false,
      noAgentView: false,
      retentionDays: null,
    },
    createdAt: now - 10 * DAY,
  };
}

export function mockView(
  profile: Profile_Serialize,
  signIn: SignInState,
  now: number,
  extra: Partial<ProfileView> = {},
): ProfileView {
  return {
    profile,
    isDefault: profile.id === 'default',
    signIn,
    message: null,
    loginExpiresAt: signIn === 'signedIn' ? now + 40 * DAY : null,
    checkedAt: now - 5 * MINUTE,
    sameAccountAs: [],
    removed: false,
    runningSessions: 0,
    loginTerminal: null,
    pendingIdentity: null,
    reloginReplacesSystemLogin: profile.id === 'default',
    ...extra,
  };
}

export function baseViews(now: number, accounts: boolean): ProfileView[] {
  const views = [
    mockView(mockProfile('mockwork', 'Work', '#5b8def', true, now), 'signedIn', now),
    mockView(mockProfile('mockhome', 'Personal', '#e0a94a', true, now), 'signedIn', now, {
      loginExpiresAt: now + 6 * DAY,
    }),
  ];
  if (!accounts) return views;
  return [
    ...views,
    mockView(mockProfile('default', 'Claude Code (existing)', '#4fb39c', true, now), 'signedIn', now),
    mockView(mockProfile('mockcli1', 'Client project', '#d0679d', false, now), 'needsSignIn', now),
    mockView(mockProfile('mockold1', 'Old laptop', '#9a7cf0', true, now), 'signedOut', now, {
      message: 'Not logged in. Run the sign-in again.',
    }),
    mockView(mockProfile('mockapi1', 'Console', '#e07a55', true, now), 'mismatch', now, {
      message:
        'The CLI reports a Console (API key) sign-in; sessions start only with a claude.ai subscription sign-in.',
    }),
    mockView(mockProfile('mockgone', 'Archive', '#a3a3a3', false, now), 'signedOut', now, { removed: true }),
  ];
}

export const PROJECTS: ProjectItem[] = [
  { id: 'mockp1', name: 'dardanus', path: 'C:\\src\\dardanus', missing: false },
  { id: 'mockp2', name: 'loontail-launcher', path: 'C:\\src\\loontail-launcher', missing: false },
];

export interface MockChat {
  id: string;
  projectId: string;
  profileId: string;
  title: string;
  status: SessionStatus;
  minutesAgo: number;
  /** A chat from the terminal days (read-only now). */
  transport?: 'pty' | 'streamJson';
}

export const CHATS: MockChat[] = [
  {
    id: 'm1',
    projectId: 'mockp1',
    profileId: 'mockwork',
    title: 'Wire the PTY host into the session view',
    status: { state: 'idle' },
    minutesAgo: 2,
  },
  {
    id: 'm2',
    projectId: 'mockp1',
    profileId: 'mockwork',
    title: "Review the bridge plugin's hook responses",
    status: { state: 'idle' },
    minutesAgo: 6,
  },
  {
    id: 'm3',
    projectId: 'mockp1',
    profileId: 'mockhome',
    title: 'Sketch the Usage pane',
    status: { state: 'idle' },
    minutesAgo: 35,
  },
  {
    id: 'm4',
    projectId: 'mockp1',
    profileId: 'mockwork',
    title: 'Fix flaky store migration test',
    status: { state: 'exited' },
    minutesAgo: 90,
  },
  {
    id: 'm5',
    projectId: 'mockp1',
    profileId: 'mockwork',
    title: 'Profile sign-in flow research',
    status: { state: 'failed' },
    minutesAgo: 180,
  },
  {
    id: 'm6',
    projectId: 'mockp2',
    profileId: 'mockhome',
    title: 'Update the release checklist',
    status: { state: 'exited' },
    minutesAgo: 50,
    transport: 'pty',
  },
];

export function listItem(
  chat: MockChat,
  views: readonly ProfileView[],
  now: number,
  open = 0,
): SessionListItem {
  const profile = views.find((v) => v.profile.id === chat.profileId)?.profile;
  return {
    session: {
      id: chat.id,
      providerId: 'claude',
      profileId: chat.profileId,
      projectId: chat.projectId,
      worktreeId: null,
      transport: chat.transport ?? 'streamJson',
      vendorSessions: [],
      title: chat.title,
      status: chat.status,
      parentSessionId: null,
      createdAt: now - chat.minutesAgo * MINUTE,
      archived: false,
    },
    projectPath: PROJECTS.find((p) => p.id === chat.projectId)?.path ?? '',
    profileLabel: profile?.label ?? '',
    profileColor: profile?.color ?? '#a3a3a3',
    lastEventAt: now - chat.minutesAgo * MINUTE,
    openInteractions: open,
    runningSubagents: 0,
  };
}

// ---------------------------------------------------------------------------------------
// Cards, shaped as the runtime's mapper builds them (crates/dardanus-adapter-claude mapper)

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
