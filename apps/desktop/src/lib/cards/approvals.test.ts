// W2-06 (roadmap "Accept"): cards that say why they ask, show hidden characters, never stall
// on a big diff, and answer only from deliberate input.

import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import DiffView from '$lib/components/cards/DiffView.svelte';
import InteractionCard from '$lib/components/cards/InteractionCard.svelte';
import { foldsIntoRow } from '$lib/chat/view';
import { ChatTimeline } from '$lib/chat/timeline.svelte';
import { chatEvent } from '$lib/chat/events';
import {
  bigWriteCard,
  folderCard,
  hiddenCard,
  interactionCard,
  permissionCard,
  planCard,
  questionCard,
  ruleCard,
  subagentCard,
} from '$lib/dev/mocks/cards';
import { handle } from '$lib/diff/worker';
import type { InteractionRequest, PolicyView, SessionEvent } from '$lib/runtime/types';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import { app, policy } from '$lib/stores';
import type { CardEntry } from '$lib/stores/sessions.svelte';
import { chat } from '$lib/testing';
import { DIFF_ROW_CAP, editDiffs, foldContext, lineDiff, MAX_DIFF_CELLS, MAX_SYNC_CELLS } from './diff';
import {
  answerFor,
  askDescription,
  askedBecause,
  askTitle,
  capText,
  cardGuard,
  cardHeadline,
  countdown,
  folderSuggestion,
  keyedOptions,
  keyOption,
  optionGroups,
  permissionPayload,
  planApproval,
  QUESTION_FREE_TEXT_VERIFIED,
  withOtherAnswers,
} from './model';
import { formModel } from './schemaForm';

const NOW = 1_800_000_000_000;
const entry = (request: InteractionRequest, extra: Partial<CardEntry> = {}): CardEntry => ({
  request,
  status: 'open',
  answeredWith: null,
  error: null,
  ...extra,
});
const html = (e: CardEntry) =>
  render(SlotHarness, { props: { component: InteractionCard, props: { entry: e } } }).body.replace(
    /<!--[^>]*-->/g,
    '',
  );

describe('cards say why they ask (P23, B13, G12)', () => {
  it('copies the CLI’s fields and names an ask rule with its source', () => {
    const p = permissionPayload(ruleCard('s1', NOW));
    expect(p).toMatchObject({
      displayTitle: 'Claude wants to run cargo publish -p monolith-bridge --dry-run',
      description: 'Packages the crate without uploading it',
      decisionReasonType: 'rule',
      matchedAskRule: { source: 'projectSettings', toolName: 'Bash', ruleContent: 'cargo publish:*' },
    });
    expect(askedBecause(p)).toEqual({
      kind: 'rule',
      source: 'projectSettings',
      sourceKey: 'card.ruleSource.projectSettings',
      rule: 'Bash(cargo publish:*)',
    });
    // Without a matched rule, the CLI's reason.
    expect(askedBecause(permissionPayload(permissionCard('s1', NOW)))).toEqual({
      kind: 'reason',
      reason: 'No allow rule matches Bash(cargo test:*)',
    });
    const out = html(entry(ruleCard('s1', NOW)));
    expect(out).toContain('Asked because of a rule in this project, for everyone: ');
    expect(out).toContain('Bash(cargo publish:*)');
    // The CLI's sentence is the title; the tool name stays in the label.
    expect(cardHeadline(ruleCard('s1', NOW))).toBe(
      'Claude wants to run cargo publish -p monolith-bridge --dry-run',
    );
    expect(out).toContain('Packages the crate without uploading it');
  });

  it('names the subagent a card comes from', () => {
    const request = subagentCard('s1', NOW);
    const t = new ChatTimeline((run) => run());
    const ev = (kind: string, payload: SessionEvent['payload'], seq: number) =>
      chatEvent({
        seq,
        ts: NOW + seq,
        sessionId: 's1',
        turnId: null,
        itemId: null,
        kind: { type: kind } as SessionEvent['kind'],
        payload,
        source: 'stream',
        raw: null,
      });
    t.apply(
      [
        ev(
          'toolCallStarted',
          {
            toolUseId: 'task1',
            name: 'Task',
            kind: 'task',
            input: { subagent_type: 'Explore', description: 'Find the settings' },
          },
          1,
        ),
        ev(
          'toolCallStarted',
          { toolUseId: 'read1', name: 'Read', kind: 'read', input: {}, parentToolUseId: 'task1' },
          2,
        ),
      ].flatMap((e) => (e ? [e] : [])),
    );
    // By the call's own row, by its parent, by the agent (task) id.
    expect(t.subagentOf('read1', null, null)?.agentType).toBe('Explore');
    expect(t.subagentOf(null, 'task1', null)?.description).toBe('Find the settings');
    expect(t.subagentOf('nope', null, permissionPayload(request).agentId)).toBeNull();
  });
});

describe('requires_user_interaction (P23)', () => {
  const request = interactionCard('s1', NOW);

  it('has no Enter approve and no session or always option', () => {
    const guard = cardGuard(request);
    expect(guard).toEqual({ keyApprove: false, denyFirst: true, why: 'interaction' });
    // Even when a session or always option slipped through, the view leaves it out.
    const withAlways = {
      ...request,
      options: [
        ...request.options,
        {
          id: 'always-0',
          label: 'Allow for this chat',
          kind: 'allowSession' as const,
          scope: 'session',
          detail: null,
          scopes: [],
        },
      ],
    };
    const groups = optionGroups(withAlways, { onlyOnce: true });
    expect(groups.always).toEqual([]);
    expect(keyOption('Enter', groups, guard)).toBeNull();
    expect(keyOption('1', groups, guard)).toBeNull();
    // Esc still denies.
    expect(keyOption('Escape', groups, guard)?.option.id).toBe('deny');
    const out = html(entry(withAlways));
    expect(out).not.toContain('data-always-option');
    expect(out).toContain('data-key-approve="false"');
    expect(out).toContain('data-opens-on="deny"');
    expect(out).not.toMatch(/Allow once<kbd[^>]*>Enter/);
    // Deny comes first and is the default button.
    expect(out.indexOf('data-option="deny"')).toBeLessThan(out.indexOf('data-option="allow-once"'));
    expect(out).toMatch(/data-option="deny" data-default-option=""/);
  });
});

describe('hidden characters (BT-06)', () => {
  it('show as tokens, warn, and open the card on Deny', () => {
    const request = hiddenCard('s1', NOW);
    expect(cardGuard(request)).toEqual({ keyApprove: false, denyFirst: true, why: 'hidden' });
    const out = html(entry(request));
    expect(out).toContain('⟨U+202E⟩');
    expect(out).toContain('⟨U+2066⟩');
    expect(out).not.toContain('\u202e');
    expect(out).toContain('data-card-hidden');
    expect(out).toContain('data-opens-on="deny"');
    // The view finds them itself too, when the runtime's flag is missing.
    const unflagged = {
      ...request,
      payload: { ...(request.payload as Record<string, never>), hiddenCharacters: false, defaultToNo: false },
    };
    expect(cardGuard(unflagged).why).toBe('hidden');
  });
});

describe('big diffs (CU-21)', () => {
  it('a 5000-line Write shows 400 rows until "Show all", and starts collapsed', () => {
    const request = bigWriteCard('s1', NOW);
    const diffs = editDiffs('Write', permissionPayload(request).input);
    expect(diffs?.[0]?.lines).toHaveLength(5000);
    const opened = render(SlotHarness, {
      props: { component: DiffView, props: { diffs, collapseBig: false } },
    }).body;
    expect(opened).toContain('data-diff-rows="5000"');
    expect(opened).toContain(`data-diff-shown="${DIFF_ROW_CAP}"`);
    expect(opened.match(/class="flex min-w-max/g)).toHaveLength(DIFF_ROW_CAP);
    expect(opened).toContain('Show all (5000 lines)');
    // In a card it opens collapsed, with its size.
    const card = html(entry(request));
    expect(card).toContain('data-diff-shown="0"');
    expect(card).toContain('Show the diff (5000 lines)');
    expect(card).toContain('+5000');
  });

  it('a 5000 × 5000 diff stays off the main thread (timing harness, < 50 ms)', () => {
    const old = Array.from({ length: 5000 }, (_, i) => `old line ${i} ${'x'.repeat(i % 40)}`).join('\n');
    const next = Array.from({ length: 5000 }, (_, i) => `new line ${i} ${'y'.repeat(i % 40)}`).join('\n');
    // What the card does on the main thread: the plain diff, the folded rows, the first 400.
    const mainThread = () => {
      const diffs = editDiffs('Edit', { file_path: 'a', old_string: old, new_string: next });
      const rows = foldContext(diffs?.[0]?.lines ?? []);
      return rows.slice(0, DIFF_ROW_CAP).length;
    };
    mainThread(); // warm-up (JIT)
    const runs: number[] = [];
    for (let i = 0; i < 5; i++) {
      const start = performance.now();
      expect(mainThread()).toBe(DIFF_ROW_CAP);
      runs.push(performance.now() - start);
    }
    runs.sort((a, b) => a - b);
    expect(runs[2]).toBeLessThan(50);
    // 25M line pairs: plain at once, and too big for the worker too.
    const d = lineDiff(old, next);
    expect(d).toMatchObject({ plain: true, cells: 25_000_000 });
    expect(d.cells).toBeGreaterThan(MAX_DIFF_CELLS);
    expect(editDiffs('Edit', { file_path: 'a', old_string: old, new_string: next })?.[0]?.refine).toBeNull();
  });

  it('between 200k and 4M cells the worker computes the LCS the main thread skipped', () => {
    const a = Array.from({ length: 1000 }, (_, i) => `line ${i}`);
    const b = a.map((l, i) => (i % 100 === 50 ? `${l} changed` : l));
    b.splice(500, 0, 'inserted');
    // A changed first and last line keep the prefix and suffix from shrinking the middle.
    const old = ['head', ...a, 'tail'].join('\n');
    const next = ['HEAD', ...b, 'TAIL'].join('\n');
    const [diff] = editDiffs('Edit', { file_path: 'a', old_string: old, new_string: next }) ?? [];
    expect(lineDiff(old, next).cells).toBeGreaterThan(MAX_SYNC_CELLS);
    expect(diff?.plain).toBe(true);
    expect(diff?.refine).toEqual({ old, new: next });
    const reply = handle({ id: 7, old, new: next });
    expect(reply.id).toBe(7);
    const added = reply.lines.filter((l) => l.kind === 'add').length;
    const removed = reply.lines.filter((l) => l.kind === 'del').length;
    // 10 changed lines, the insert, the changed first and last line: not 1002 out, 1003 in.
    expect({ added, removed }).toEqual({ added: 13, removed: 12 });
  });

  it('the JSON view and long texts keep the same cap', () => {
    const long = Array.from({ length: 1000 }, (_, i) => `l${i}`).join('\n');
    expect(capText(long)).toMatchObject({ more: true, lines: 1000 });
    expect(capText(long).text.split('\n')).toHaveLength(400);
    expect(capText('x'.repeat(30_000)).text).toHaveLength(20_000);
    expect(capText('short')).toEqual({ text: 'short', more: false, lines: 1 });
  });
});

describe('keys only with focus (ux-audit P0-4)', () => {
  const request = permissionCard('s1', NOW);
  const groups = optionGroups(request);
  const guard = cardGuard(request);

  it('Enter allows once, Esc denies, 1-4 pick the approve options in order', () => {
    expect(guard.keyApprove).toBe(true);
    expect(keyOption('Enter', groups, guard)?.option.id).toBe('allow-once');
    expect(keyOption('Escape', groups, guard)?.option.id).toBe('deny');
    expect(keyedOptions(groups).map((v) => v.option.id)).toEqual(['allow-once', 'always-0']);
    expect(keyOption('2', groups, guard)?.option.id).toBe('always-0');
    expect(keyOption('3', groups, guard)).toBeNull();
    expect(keyOption('a', groups, guard)).toBeNull();
  });

  it('are handled on the card itself, never on the window or the document', async () => {
    // The card's own keydown only sees keys while focus is inside it (the source has no
    // global key listener).
    const source = (await import('$lib/components/cards/InteractionCard.svelte?raw')).default as string;
    expect(source).toContain('{onkeydown}');
    expect(source).not.toMatch(/<svelte:(window|document|body)/);
    expect(source).not.toMatch(/addEventListener\(/);
  });

  it('the countdown shows only in the last 10 minutes', () => {
    expect(countdown(null, NOW)).toBeNull();
    expect(countdown(NOW + 11 * 60_000, NOW)).toBeNull();
    expect(countdown(NOW + 9 * 60_000 + 41_000, NOW)).toBe('9:41');
    expect(countdown(NOW - 5, NOW)).toBe('0:00');
  });
});

describe('Deny with a note and Deny and stop (B9)', () => {
  const groups = optionGroups(permissionCard('s1', NOW));
  const deny = groups.main.find((v) => v.option.id === 'deny');
  const allow = groups.main.find((v) => v.option.id === 'allow-once');

  it('a deny carries the note and, on Deny and stop, interrupt: true', () => {
    if (!deny || !allow) throw new Error('missing option');
    expect(answerFor(deny, null, ' run the unit tests only ', null, true)).toEqual({
      optionId: 'deny',
      formValues: null,
      message: 'run the unit tests only',
      destination: null,
      interrupt: true,
    });
    // Never on an allow.
    expect(answerFor(allow, null, '', null, true).interrupt).toBe(false);
    const out = html(entry(permissionCard('s1', NOW)));
    expect(out).toContain('Deny with a note');
    expect(out).toContain('Deny and stop');
  });

  it('elicitations offer one Decline', () => {
    const request: InteractionRequest = {
      id: 'e1',
      sessionId: 's1',
      itemId: null,
      kind: { type: 'elicitation' },
      title: 'gh',
      payload: { mcpServerName: 'issue-tracker', message: 'Where?', mode: 'form' },
      options: [
        { id: 'accept', label: 'Submit', kind: 'allowOnce', scope: null, detail: null, scopes: [] },
        { id: 'decline', label: 'Decline', kind: 'deny', scope: null, detail: null, scopes: [] },
        { id: 'cancel', label: 'Cancel', kind: 'cancel', scope: null, detail: null, scopes: [] },
      ],
      form: { type: 'object', properties: { title: { type: 'string', title: 'Title' } } },
      expiresAt: null,
    };
    const out = html(entry(request));
    expect(out).toContain('issue-tracker asks');
    expect(out).toContain('data-option="decline"');
    expect(out).not.toContain('data-option="cancel"');
  });
});

describe('the remember options under allowManagedPermissionRulesOnly (W2-12 fixture)', () => {
  it('render none', () => {
    const request = folderCard('s9', NOW);
    // Without the policy: the rule option and the folder option.
    const before = html(entry(request));
    expect(before).toContain('data-always-option="always-0"');
    app.sessions = [chat('s9', 'p9', { profileId: 'work1234', transport: 'streamJson' })];
    const managed: PolicyView = {
      profileId: 'work1234',
      projectId: null,
      keys: [
        {
          key: 'allowManagedPermissionRulesOnly',
          source: { kind: 'managedFile', location: 'C:\\Program Files\\ClaudeCode\\managed-settings.json' },
          effect: 'noRememberRules',
        },
      ],
      notes: [],
      mayApplyUnknown: false,
    } as unknown as PolicyView;
    policy.apply(managed);
    const after = html(entry(request));
    expect(after).not.toContain('data-always-option="always-0"');
    expect(after).toContain('data-rules-off');
    // Adding a folder saves no rule: it stays.
    expect(after).toContain('data-always-option="always-1"');
    app.sessions = [];
  });
});

describe('an addDirectories suggestion (B10)', () => {
  it('reads as adding the folder to the chat', () => {
    const request = folderCard('s1', NOW);
    const option = request.options.find((o) => o.id === 'always-1');
    expect(option && folderSuggestion(option)).toEqual(['C:\\src\\shared-fixtures']);
    expect(folderSuggestion({ detail: '{"type":"addRules"}' })).toBeNull();
    const out = html(entry(request));
    expect(out).toContain('Allow, and add this folder to the chat');
    expect(out).toContain('data-folder-suggestion');
    expect(out).toContain('C:\\src\\shared-fixtures');
  });
});

describe('plans (ux-audit P1-6)', () => {
  const request = planCard('s1', NOW);

  it('Keep planning is neutral', () => {
    const keep = optionGroups(request).main.find((v) => v.option.id === 'keep-planning');
    expect(keep?.tone).toBe('outline');
  });

  it('Approve continues in the picked mode, with the CLI’s option when it has one', () => {
    // The mock's setMode option has no detail: the mode change goes on the same click.
    expect(planApproval(request, 'default')).toEqual({ optionId: 'approve', thenMode: 'default' });
    expect(planApproval(request, 'auto')).toEqual({ optionId: 'approve', thenMode: 'auto' });
    const own = {
      ...request,
      options: request.options.map((o) =>
        o.id === 'approve-mode-0'
          ? { ...o, detail: JSON.stringify({ type: 'setMode', mode: 'acceptEdits', destination: 'session' }) }
          : o,
      ),
    };
    expect(planApproval(own, 'acceptEdits')).toEqual({ optionId: 'approve-mode-0', thenMode: null });
  });

  it('free text after "Other…" goes as the answer (V1, QUESTION_FREE_TEXT_VERIFIED)', () => {
    expect(QUESTION_FREE_TEXT_VERIFIED).toBe(true);
    expect(withOtherAnswers({ q0: 'WebGL' }, { q0: 'Canvas 2D' }, false)).toEqual({ q0: 'WebGL' });
    expect(withOtherAnswers({ q0: 'WebGL', q1: ['vitest'] }, { q0: ' Canvas 2D ', q1: '' })).toEqual({
      q0: 'Canvas 2D',
      q1: ['vitest'],
    });
    // Where several may be picked, the own words join them.
    expect(withOtherAnswers({ q1: ['vitest'] }, { q1: 'playwright' })).toEqual({
      q1: ['vitest', 'playwright'],
    });
    expect(withOtherAnswers({}, { q1: 'playwright' })).toEqual({ q1: 'playwright' });
  });

  it("a question's form offers its labels and the user's own words (F1)", () => {
    const own = { type: 'string', minLength: 1, maxLength: 4000 };
    const labels = (...l: string[]) => ({ anyOf: [{ type: 'string', enum: l }, own] });
    const model = formModel({
      type: 'object',
      properties: {
        q0: { ...labels('Red', 'Blue'), title: 'Which color?', 'x-optionDescriptions': ['Bold', 'Calm'] },
        q1: { type: 'array', items: labels('a', 'b'), minItems: 1, 'x-optionDescriptions': ['A', ''] },
        q2: { type: 'string', enum: ['x'] },
      },
      required: ['q0', 'q1', 'q2'],
    });
    expect(model.supported).toBe(true);
    expect(model.fields.map((f) => [f.key, f.kind, f.freeText])).toEqual([
      ['q0', 'choice', { maxLength: 4000 }],
      ['q1', 'multiChoice', { maxLength: 4000 }],
      ['q2', 'choice', null],
    ]);
    expect(model.fields[0]?.choices).toEqual([
      { value: 'Red', label: 'Red', description: 'Bold' },
      { value: 'Blue', label: 'Blue', description: 'Calm' },
    ]);
    expect(model.fields[1]?.choices[0]?.description).toBe('A');
    // The card shows the field under each question that takes the user's own words.
    const card = html(entry(questionCard('s1', NOW)));
    expect(card).toContain('data-question-other="q0"');
    expect(card).toContain('data-question-other="q1"');
    expect(card).not.toContain('data-card-note');
  });
});

describe('a card without the CLI’s own sentence reads well (F16)', () => {
  // V1: no `title`, `display_name` is the tool's name.
  const real = (tool: string, input: Record<string, string>, extra: Record<string, string> = {}) => ({
    ...permissionCard('s1', NOW),
    title: tool,
    payload: {
      ...(permissionCard('s1', NOW).payload as Record<string, never>),
      toolName: tool,
      toolInput: input,
      displayName: tool,
      displayTitle: null,
      ...extra,
    },
  });

  it('names what it asks for; the label names the tool', () => {
    const bash = html(entry(real('Bash', { command: 'touch local.txt' })));
    expect(bash).toMatch(/<h3[^>]*>\s*Run a command\s*<\/h3>/u);
    expect(bash).toMatch(/data-card-tool[^>]*>\s*Bash/u);
    expect(html(entry(real('Read', { file_path: 'C:\\x\\a.txt' })))).toMatch(/Read a file\s*<\/h3>/u);
    // A tool of its own keeps its name; a display name that says more wins.
    expect(html(entry(real('mcp__db__query', {})))).toMatch(/mcp__db__query\s*<\/h3>/u);
    expect(askTitle({ tool: 'Bash', displayTitle: null, displayName: 'Bash command' })).toEqual({
      text: 'Bash command',
    });
    expect(
      askTitle({ tool: 'Bash', displayTitle: 'Claude wants to run ls', displayName: 'Bash' }),
    ).toBeNull();
  });

  it('does not repeat the command or the path as its description', () => {
    const described = (tool: string, input: Record<string, string>, description: string | null) =>
      askDescription({ tool, input, description });
    expect(described('Bash', { command: 'ping -n 100 127.0.0.1' }, 'ping -n 100 127.0.0.1')).toBeNull();
    expect(described('Bash', { command: 'touch a' }, 'Create empty file a')).toBe('Create empty file a');
    expect(described('Bash', { command: 'touch a', description: 'Create a' }, null)).toBe('Create a');
    const path = 'C:\\Users\\<user>\\AppData\\x\\extra.txt';
    expect(described('Read', { file_path: path }, '~\\AppData\\x\\extra.txt')).toBeNull();
    expect(described('Read', { file_path: path }, path)).toBeNull();
    expect(described('Read', { file_path: path }, null)).toBeNull();
  });
});

describe('an answered card folds into its tool row (ux-audit P0-4)', () => {
  it('only when it was answered and its call is a top-level row', () => {
    const t = new ChatTimeline((run) => run());
    const ev = (kind: string, payload: SessionEvent['payload'], seq: number) => {
      const e = chatEvent({
        seq,
        ts: NOW + seq,
        sessionId: 's1',
        turnId: null,
        itemId: null,
        kind: { type: kind } as SessionEvent['kind'],
        payload,
        source: 'stream',
        raw: null,
      });
      return e ? [e] : [];
    };
    const base = permissionCard('s1', NOW);
    const request = { ...base, payload: { ...(base.payload as Record<string, never>), toolUseId: 'bash1' } };
    t.apply([
      ...ev(
        'toolCallStarted',
        { toolUseId: 'bash1', name: 'Bash', kind: 'bash', input: { command: 'ls' } },
        1,
      ),
      ...ev('interactionOpened', { request: request as never }, 2),
    ]);
    const card = t.items.find((i) => i.kind === 'card');
    if (!card) throw new Error('no card row');
    const rowOf = (key: string) => t.get(key);
    expect(foldsIntoRow(card, () => entry(request), rowOf)).toBe(false);
    expect(
      foldsIntoRow(card, () => entry(request, { status: 'answered', answeredWith: 'allow-once' }), rowOf),
    ).toBe(true);
    expect(foldsIntoRow(card, () => entry(request, { status: 'expired' }), rowOf)).toBe(false);
  });
});
