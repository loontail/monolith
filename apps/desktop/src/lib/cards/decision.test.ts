// A card's words and guards (docs/design/redesign/chat.md 2.13): its kind and title, the lines under
// it, what "Always allow…" offers, and when no key may approve it. When a key may answer at all is
// CardDock's gate (cards.dom.test.ts).

import { describe, expect, it } from 'vitest';
import { en } from '$lib/i18n/en';
import type { InteractionOption, InteractionRequest } from '$lib/runtime/types';
import {
  alwaysGroups,
  askKind,
  askTitle,
  cardLines,
  decisionKind,
  fileName,
  guardText,
  mcpServer,
  mcpTool,
} from './decision';
import { cardGuard } from './model';

const opt = (o: Partial<InteractionOption> & Pick<InteractionOption, 'id' | 'kind'>): InteractionOption => ({
  label: o.id,
  scope: null,
  detail: null,
  scopes: [],
  ...o,
});

/** The runtime's `toolKind` of a tool (mapper.rs `tool_kind`). */
const TOOL_KIND: Readonly<Record<string, string>> = {
  Bash: 'bash',
  Edit: 'edit',
  Write: 'write',
  Read: 'read',
  Glob: 'search',
  WebFetch: 'web',
  WebSearch: 'web',
  Agent: 'task',
  Skill: 'skill',
  Workflow: 'workflow',
};

const ask = (
  toolName: string,
  toolInput: Record<string, unknown> = {},
  extra: Record<string, unknown> = {},
) =>
  ({
    id: 'r1',
    sessionId: 's1',
    itemId: null,
    kind: { type: 'permission' },
    title: toolName,
    payload: {
      toolName,
      toolInput,
      ...(TOOL_KIND[toolName] ? { toolKind: TOOL_KIND[toolName] } : {}),
      ...(toolName.startsWith('mcp__') ? { toolKind: 'mcp' } : {}),
      ...extra,
    },
    options: [opt({ id: 'allow-once', kind: 'allowOnce' }), opt({ id: 'deny', kind: 'deny' })],
    form: null,
    expiresAt: null,
  }) as InteractionRequest;

const title = (request: InteractionRequest) => {
  const w = askTitle(request);
  let text: string = en[w.key];
  for (const [k, v] of Object.entries(w.values ?? {})) text = text.replace(`{${k}}`, v);
  return text;
};

describe('a card’s kind and title', () => {
  it('goes by the runtime’s payload.toolKind alone', () => {
    expect(askKind(ask('Bash'))).toBe('bash');
    expect(askKind(ask('shell', {}, { toolKind: 'bash' }))).toBe('bash');
    expect(askKind(ask('create_issue', {}, { toolKind: 'mcp', mcpServer: { name: 'tracker' } }))).toBe('mcp');
    // A kind the runtime did not name is `other`, whatever the tool is called.
    expect(askKind(ask('Grep', {}, { toolKind: undefined }))).toBe('other');
    expect(askKind(ask('Frobnicate'))).toBe('other');
    expect(askKind(ask('Frobnicate', {}, { toolKind: 'nonsense' }))).toBe('other');
  });

  it('asks in the words of chat.md 2.13', () => {
    expect(title(ask('Bash', { command: 'cargo test' }))).toBe('Run this command?');
    expect(title(ask('Edit', { file_path: 'C:\\src\\atlas\\resize.rs' }))).toBe('Edit resize.rs?');
    expect(title(ask('Write', { file_path: '/home/x/notes.md' }))).toBe('Write notes.md?');
    expect(title(ask('Edit', {}))).toBe('Make these edits?');
    expect(title(ask('Read', { file_path: 'a' }))).toBe('Read this file?');
    expect(title(ask('Glob', { pattern: '*.rs' }))).toBe('Search here?');
    expect(title(ask('WebFetch', { url: 'https://example.com' }))).toBe('Open this page?');
    expect(title(ask('WebSearch', { query: 'tauri' }))).toBe('Search the web?');
    expect(title(ask('mcp__tracker__create_issue'))).toBe('Use create_issue of tracker?');
    expect(title(ask('Agent', {}))).toBe('Start an agent?');
    expect(title(ask('Skill', {}))).toBe('Use this skill?');
    expect(title(ask('Workflow', {}))).toBe('Run this workflow?');
    expect(title(ask('Frobnicate'))).toBe('Allow Frobnicate?');
  });

  it('reads MCP names and file names', () => {
    expect(mcpTool('mcp__my_server__create_issue')).toBe('create_issue');
    expect(mcpServer({ tool: 'mcp__my_server__create_issue', server: null })).toBe('my_server');
    expect(mcpServer({ tool: 'x', server: 'tracker' })).toBe('tracker');
    expect(fileName('C:\\a\\b\\c.rs')).toBe('c.rs');
    expect(fileName('/a/b/')).toBe('b');
  });

  it('is unknown when Monolith cannot show it or it offers nothing', () => {
    expect(decisionKind(ask('Bash'))).toBe('permission');
    expect(decisionKind({ ...ask('Bash'), options: [] })).toBe('unknown');
    expect(decisionKind({ ...ask('Bash'), kind: { type: 'auth' } })).toBe('unknown');
    expect(decisionKind({ ...ask('Bash'), kind: { type: 'planApproval' } })).toBe('plan');
    expect(decisionKind({ ...ask('Bash'), kind: { type: 'elicitation' } })).toBe('elicitation');
  });
});

describe('the lines under a title', () => {
  it('say only what is true, in order', () => {
    const request = ask(
      'Read',
      { file_path: 'D:\\other\\a.txt' },
      {
        cwd: 'C:\\src\\other',
        blockedPath: 'D:\\other\\a.txt',
        mcpServer: { name: 'tracker', source: 'plugin' },
        matchedAskRule: { source: 'policySettings', toolName: 'Read', ruleContent: 'D:/**' },
        defaultToNo: true,
      },
    );
    expect(cardLines(request, { cwd: 'C:\\src\\atlas', agent: 'Explore' })).toEqual([
      { kind: 'agent', agent: 'Explore' },
      { kind: 'cwd', folder: 'C:\\src\\other' },
      { kind: 'outside', path: 'D:\\other\\a.txt' },
      { kind: 'server', name: 'tracker', source: 'plugin' },
      {
        kind: 'rule',
        source: 'policySettings',
        sourceKey: 'card.ruleSource.policySettings',
        rule: 'Read(D:/**)',
      },
      { kind: 'guard', why: 'defaultToNo' },
    ]);
    // The chat's own folder, written another way, is no line; nor a mode's or a folder's reason.
    const plain = ask(
      'Bash',
      {},
      { cwd: 'c:/src/atlas/', decisionReason: 'mode', decisionReasonType: 'mode' },
    );
    expect(cardLines(plain, { cwd: 'C:\\src\\atlas', agent: null })).toEqual([]);
    expect(
      cardLines(ask('Bash', {}, { decisionReason: 'No rule matches' }), { cwd: null, agent: null }),
    ).toEqual([{ kind: 'reason', reason: 'No rule matches' }]);
  });
});

describe('"Always allow…"', () => {
  const rule = (destination: string) =>
    JSON.stringify({
      type: 'addRules',
      rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }],
      behavior: 'allow',
      destination,
    });
  const request = {
    ...ask('Bash'),
    options: [
      opt({ id: 'allow-once', kind: 'allowOnce' }),
      opt({
        id: 'always-0',
        kind: 'allowAlways',
        scope: 'localSettings',
        detail: rule('localSettings'),
        scopes: ['localSettings', 'session', 'projectSettings', 'userSettings'],
      }),
      opt({
        id: 'always-1',
        kind: 'allowSession',
        scope: 'session',
        detail: JSON.stringify({ type: 'setMode', mode: 'acceptEdits', destination: 'session' }),
      }),
      opt({ id: 'deny', kind: 'deny' }),
    ],
  } as InteractionRequest;

  it('lists each suggestion with the scopes it offered, saving for everyone marked', () => {
    const groups = alwaysGroups(request);
    expect(groups.map((g) => [g.kind, g.rule])).toEqual([
      ['rule', 'Bash(npm test:*)'],
      ['mode', null],
    ]);
    expect(groups[0]?.rows.map((r) => [r.optionId, r.scope, r.everyone, r.file])).toEqual([
      ['always-0', 'localSettings', false, 'card.scope.localSettings.file'],
      ['always-0', 'session', false, null],
      ['always-0', 'projectSettings', true, 'card.scope.projectSettings.file'],
      ['always-0', 'userSettings', false, 'card.scope.userSettings.file'],
    ]);
    expect(groups[1]?.rows).toEqual([
      {
        optionId: 'always-1',
        scope: 'session',
        words: { kind: 'mode', mode: 'card.mode.acceptEdits', scope: 'card.scope.session.phrase' },
        everyone: false,
        file: null,
      },
    ]);
    expect(
      en['card.always.modeRow']
        .replace('{mode}', en['card.mode.acceptEdits'])
        .replace('{scope}', en['card.scope.session.phrase']),
    ).toBe('Accept edits in this chat');
  });

  it('offers no rule under managed rules only, and nothing on a card the user must answer himself', () => {
    expect(alwaysGroups(request, { rulesOff: true }).map((g) => g.kind)).toEqual(['mode']);
    const careful = {
      ...request,
      payload: { ...(request.payload as object), requiresUserInteraction: true },
    };
    expect(alwaysGroups(careful as InteractionRequest)).toEqual([]);
  });
});

describe('guards', () => {
  it('take every key that approves from a careful permission card, with a line per reason', () => {
    expect(cardGuard(ask('Bash'))).toEqual({ keyApprove: true, denyFirst: false, why: [] });
    const hidden = cardGuard(ask('Bash', { command: 'echo a\u202eb' }));
    expect(hidden).toEqual({ keyApprove: false, denyFirst: true, why: ['hidden'] });
    const all = ask(
      'Bash',
      { command: 'echo a\u200bb' },
      { requiresUserInteraction: true, defaultToNo: true },
    );
    expect(cardGuard(all).why).toEqual(['hidden', 'interaction', 'defaultToNo']);
    expect(cardLines(all, { cwd: null, agent: null })).toEqual([
      { kind: 'guard', why: 'hidden' },
      { kind: 'guard', why: 'interaction' },
      { kind: 'guard', why: 'defaultToNo' },
    ]);
    const t = (key: keyof typeof en, values: Record<string, string | number> = {}) =>
      Object.entries(values).reduce((s: string, [k, v]) => s.replace(`{${k}}`, String(v)), en[key]);
    expect(guardText('hidden', t)).toBe('Holds hidden characters, shown as codes');
    expect(guardText('interaction', t)).toBe('Claude asks you to decide this yourself');
    expect(guardText('defaultToNo', t)).toBe('Claude suggests denying this');
  });

  it('guard a plan that hides characters or that the CLI advises against, not one it only asks', () => {
    const plan = (input: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
      ({
        ...ask('ExitPlanMode', input, { requiresUserInteraction: true, ...extra }),
        kind: { type: 'planApproval' },
      }) as InteractionRequest;
    expect(cardGuard(plan({ plan: '1. Read' }))).toEqual({ keyApprove: true, denyFirst: false, why: [] });
    expect(cardLines(plan({ plan: '1. Read' }), { cwd: null, agent: null })).toEqual([]);
    const hidden = plan({ plan: '1. Read\u{E0041}' });
    expect(cardGuard(hidden)).toEqual({ keyApprove: false, denyFirst: true, why: ['hidden'] });
    expect(cardLines(hidden, { cwd: null, agent: null })).toEqual([{ kind: 'guard', why: 'hidden' }]);
    expect(cardGuard(plan({ plan: 'x' }, { defaultToNo: true })).why).toEqual(['defaultToNo']);
    // A question is answered with the user's own choices: the key may send them.
    const question = cardGuard({
      ...ask('AskUserQuestion', {}, { requiresUserInteraction: true, hiddenCharacters: true }),
      kind: { type: 'question' },
    });
    expect(question).toEqual({ keyApprove: true, denyFirst: false, why: [] });
  });
});
