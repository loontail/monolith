// The permission card (docs/design/redesign/chat.md 2.13; W2-06): it says what it asks and why, shows
// hidden characters as codes, never stalls on a big diff, offers only the scopes the request
// offered, and answers only from deliberate input. Rendered on the server, as the app draws it.

import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import DiffView from '$lib/components/cards/DiffView.svelte';
import PermissionCard from '$lib/components/cards/PermissionCard.svelte';
import { recordOf } from '$lib/chat/records';
import { stepAnswer, stepMark } from '$lib/chat/steps';
import { ChatTimeline } from '$lib/chat/timeline.svelte';
import { chatEvent } from '$lib/chat/events';
import {
  bigWriteCard,
  folderCard,
  hiddenCard,
  interactionCard,
  permissionCard,
  planCard,
  ruleCard,
  subagentCard,
} from '$lib/dev/mocks/cards';
import { handle } from '$lib/diff/worker';
import { Gate } from '$lib/gate.svelte';
import type { InteractionRequest, PolicyView, SessionEvent } from '$lib/runtime/types';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import { app, policy } from '$lib/stores';
import type { CardEntry } from '$lib/stores/sessions.svelte';
import { chat } from '$lib/testing';
import { alwaysGroups } from './decision';
import { DIFF_ROW_CAP, editDiffs, foldContext, lineDiff, MAX_DIFF_CELLS, MAX_SYNC_CELLS } from './diff';
import {
  answerFor,
  askedBecause,
  cardGuard,
  cardHeadline,
  countdown,
  folderSuggestion,
  optionGroups,
  permissionPayload,
  planApproval,
} from './model';

const NOW = 1_800_000_000_000;
const entry = (request: InteractionRequest, extra: Partial<CardEntry> = {}): CardEntry => ({
  request,
  status: 'open',
  answeredWith: null,
  error: null,
  ...extra,
});
const html = (e: CardEntry) =>
  render(SlotHarness, {
    props: { component: PermissionCard, props: { entry: e, gate: new Gate(0), context: 'atlas' } },
  }).body.replace(/<!--[^>]*-->/g, '');
const text = (markup: string) =>
  markup
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

describe('a card says what it asks and why (P23, B13, G12)', () => {
  it('names an ask rule with its source, under the title', () => {
    const p = permissionPayload(ruleCard('s1', NOW));
    expect(p).toMatchObject({
      decisionReasonType: 'rule',
      matchedAskRule: { source: 'projectSettings', toolName: 'Bash', ruleContent: 'cargo publish:*' },
    });
    expect(askedBecause(p)).toEqual({
      kind: 'rule',
      source: 'projectSettings',
      sourceKey: 'card.ruleSource.projectSettings',
      rule: 'Bash(cargo publish:*)',
    });
    const out = html(entry(ruleCard('s1', NOW)));
    expect(text(out)).toContain(
      'Run this command? atlas Asked because of a rule in this project, for everyone: Bash(cargo publish:*)',
    );
    // The command in full; the CLI's own sentence names the card in the Inbox.
    expect(text(out)).toContain('cargo publish -p monolith-bridge --dry-run');
    expect(cardHeadline(ruleCard('s1', NOW))).toBe(
      'Claude wants to run cargo publish -p monolith-bridge --dry-run',
    );
  });

  it('says the CLI’s reason without a rule, and names the subagent that asks', () => {
    expect(text(html(entry(permissionCard('s1', NOW))))).toContain(
      'No allow rule matches Bash(cargo test:*)',
    );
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
    expect(t.subagentOf('read1', null, null)?.agentType).toBe('Explore');
    expect(t.subagentOf(null, 'task1', null)?.description).toBe('Find the settings');
    expect(t.subagentOf('nope', null, permissionPayload(request).agentId)).toBeNull();
    // Without the chat in this store, the card knows only that an agent asks.
    expect(text(html(entry(request)))).toContain('Asked by an agent');
    const typed = {
      ...request,
      payload: { ...(request.payload as Record<string, never>), agentType: 'Explore' },
    };
    expect(text(html(entry(typed)))).toContain('Asked by Explore');
  });
});

describe('a card the user must answer himself (P23)', () => {
  const request = interactionCard('s1', NOW);

  it('opens on Deny, no key approves, and nothing is offered to remember', () => {
    expect(cardGuard(request)).toEqual({ keyApprove: false, denyFirst: true, why: 'interaction' });
    const withAlways = {
      ...request,
      options: [
        ...request.options,
        {
          id: 'always-0',
          label: 'Allow for this chat',
          kind: 'allowSession' as const,
          scope: 'session',
          detail: JSON.stringify({
            type: 'addRules',
            rules: [{ toolName: 'Bash' }],
            behavior: 'allow',
            destination: 'session',
          }),
          scopes: [],
        },
      ],
    };
    expect(optionGroups(withAlways, { onlyOnce: true }).always).toEqual([]);
    expect(alwaysGroups(withAlways)).toEqual([]);
    const out = html(entry(withAlways));
    expect(out).not.toContain('data-always');
    // Deny is where the focus goes; Allow once is quiet and has no key.
    expect(out).toMatch(/data-card-deny="true" data-card-focus=""/);
    expect(out).not.toContain('Ctrl Enter');
    expect(text(out)).toContain('Claude asks you to decide this yourself');
  });
});

describe('hidden characters (BT-06)', () => {
  it('show as codes, say so, and open the card on Deny', () => {
    const request = hiddenCard('s1', NOW);
    expect(cardGuard(request)).toEqual({ keyApprove: false, denyFirst: true, why: 'hidden' });
    const out = html(entry(request));
    expect(out).toContain('⟨U+202E⟩');
    expect(out).toContain('⟨U+2066⟩');
    expect(out).not.toContain('\u202e');
    expect(text(out)).toContain('Holds hidden characters, shown as codes');
    expect(out).toContain('data-card-focus');
    // The view finds them itself too, when the runtime's flag is missing.
    const unflagged = {
      ...request,
      payload: { ...(request.payload as Record<string, never>), hiddenCharacters: false, defaultToNo: false },
    };
    expect(cardGuard(unflagged).why).toBe('hidden');
  });
});

describe('big diffs (CU-21)', () => {
  it('a 5000-line Write shows 400 rows until "Show all", in a block that scrolls', () => {
    const request = bigWriteCard('s1', NOW);
    const diffs = editDiffs('Write', permissionPayload(request).input);
    expect(diffs?.[0]?.lines).toHaveLength(5000);
    const opened = render(SlotHarness, {
      props: { component: DiffView, props: { diffs, collapseBig: false } },
    }).body;
    expect(opened).toContain('data-diff-rows="5000"');
    expect(opened).toContain(`data-diff-shown="${DIFF_ROW_CAP}"`);
    // In a card: one block of the file, at most 360 px high, its first 400 rows.
    const card = html(entry(request));
    expect(card).toContain('data-diff-block');
    expect(card).toContain('max-height: 360px');
    expect(card).toContain('+5000');
    expect(text(card)).toContain('Write ');
  });

  it('a 5000 × 5000 diff stays off the main thread (timing harness, < 50 ms)', () => {
    const old = Array.from({ length: 5000 }, (_, i) => `old line ${i} ${'x'.repeat(i % 40)}`).join('\n');
    const next = Array.from({ length: 5000 }, (_, i) => `new line ${i} ${'y'.repeat(i % 40)}`).join('\n');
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
    const d = lineDiff(old, next);
    expect(d).toMatchObject({ plain: true, cells: 25_000_000 });
    expect(d.cells).toBeGreaterThan(MAX_DIFF_CELLS);
    expect(editDiffs('Edit', { file_path: 'a', old_string: old, new_string: next })?.[0]?.refine).toBeNull();
  });

  it('between 200k and 4M cells the worker computes the LCS the main thread skipped', () => {
    const a = Array.from({ length: 1000 }, (_, i) => `line ${i}`);
    const b = a.map((l, i) => (i % 100 === 50 ? `${l} changed` : l));
    b.splice(500, 0, 'inserted');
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
    expect({ added, removed }).toEqual({ added: 13, removed: 12 });
  });
});

describe('no bare key answers a card (chat.md H5)', () => {
  it('only Allow once names its keys; the card listens to no key of its own', async () => {
    const out = html(entry(permissionCard('s1', NOW)));
    expect(out.match(/aria-keyshortcuts="[^"]*"/g)).toEqual(['aria-keyshortcuts="Control+Enter"']);
    expect(text(out)).toContain('Allow once Ctrl Enter');
    const source = (await import('$lib/components/cards/PermissionCard.svelte?raw')).default as string;
    expect(source).not.toContain('{onkeydown}');
    expect(source).not.toMatch(/<svelte:(window|document|body)/);
    expect(source).not.toMatch(/addEventListener\(/);
  });

  it('the time left shows only in the last 10 minutes', () => {
    expect(countdown(null, NOW)).toBeNull();
    expect(countdown(NOW + 11 * 60_000, NOW)).toBeNull();
    expect(countdown(NOW + 9 * 60_000 + 41_000, NOW)).toBe('9:41');
    expect(countdown(NOW - 5, NOW)).toBe('0:00');
  });
});

describe('Deny takes a reason (chat.md H7)', () => {
  const groups = optionGroups(permissionCard('s1', NOW));
  const deny = groups.main.find((v) => v.option.id === 'deny');
  const allow = groups.main.find((v) => v.option.id === 'allow-once');

  it('a deny carries it; nothing a card sends ends the turn', () => {
    if (!deny || !allow) throw new Error('missing option');
    expect(answerFor(deny, null, ' run the unit tests only ')).toEqual({
      optionId: 'deny',
      formValues: null,
      message: 'run the unit tests only',
      destination: null,
      interrupt: false,
    });
    expect(answerFor(allow, null, 'ignored').message).toBeNull();
    const out = html(entry(permissionCard('s1', NOW)));
    expect(out).toContain('placeholder="or say what to do instead"');
    expect(out).not.toContain('Deny and stop');
    expect(out).not.toContain('View rules');
  });
});

describe('"Always allow…" (chat.md 2.13)', () => {
  it('offers each suggestion’s scopes in the runtime’s order, and nothing else', () => {
    const groups = alwaysGroups(permissionCard('s1', NOW));
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ kind: 'rule', rule: 'Bash(cargo test:*)' });
    expect(groups[0]?.rows.map((r) => [r.scope, r.everyone])).toEqual([
      ['localSettings', false],
      ['session', false],
      ['projectSettings', true],
      ['userSettings', false],
    ]);
    expect(html(entry(permissionCard('s1', NOW)))).toContain('data-always');
  });

  it('a folder is its own group with the path; under managed rules only it stays', () => {
    const request = folderCard('s9', NOW);
    const option = request.options.find((o) => o.id === 'always-1');
    expect(option && folderSuggestion(option)).toEqual(['C:\\src\\shared-fixtures']);
    expect(folderSuggestion({ detail: '{"type":"addRules"}' })).toBeNull();
    expect(alwaysGroups(request).map((g) => g.kind)).toEqual(['rule', 'folder']);
    expect(alwaysGroups(request)[1]?.rows[0]?.words).toEqual({
      kind: 'text',
      text: 'C:\\src\\shared-fixtures',
    });
    expect(alwaysGroups(request, { rulesOff: true }).map((g) => g.kind)).toEqual(['folder']);
    // The account's policy turns the rules off on the card.
    app.sessions = [chat('s9', 'p9', { profileId: 'work1234' })];
    const managed = {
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
    expect(html(entry(request))).toContain('data-always');
    const rulesOnly = { ...request, options: request.options.filter((o) => o.id !== 'always-1') };
    expect(html(entry(rulesOnly))).not.toContain('data-always');
    app.sessions = [];
  });
});

describe('plans (chat.md 2.18)', () => {
  const request = planCard('s1', NOW);

  it('Approve goes on in the picked mode, with the CLI’s option when it has one', () => {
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
    // Keep planning carries the feedback.
    const keep = optionGroups(request).main.find((v) => v.option.id === 'keep-planning');
    if (!keep) throw new Error('no Keep planning');
    expect(answerFor(keep, null, 'Split step 2').message).toBe('Split step 2');
  });
});

describe('an answered permission stands in the step of its call (chat.md 2.19)', () => {
  it('as how it was answered, and never as a record of its own', () => {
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
    const call = t.get('bash1');
    if (call?.kind !== 'tool') throw new Error('no call');
    const step = { kind: 'call' as const, key: 'bash1', item: call };
    const open = entry(request);
    expect(stepMark(step, open)).toBe('waits');
    expect(recordOf(open)).toBeNull();
    const allowed = entry(request, { status: 'answered', answeredWith: 'allow-once' });
    expect(stepAnswer(allowed)).toBe('allowOnce');
    expect(recordOf(allowed)).toBeNull();
    const denied = entry(request, { status: 'answered', answeredWith: 'deny' });
    expect(stepAnswer(denied)).toBe('deny');
    expect(stepMark(step, denied)).toBe('denied');
    expect(stepAnswer(entry(request, { status: 'expired' }))).toBeNull();
  });
});
