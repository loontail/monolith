// W3-12: the lineage view's rows (the parents' history by reference above dividers), the
// bubble that offers Branch from here, and the chat menu's Branch chat item.

import { describe, expect, it } from 'vitest';
import type { Value } from '$lib/ipc/client';
import type { LineageLink, SessionEvent } from '$lib/runtime/types';
import { chatEvent, type ChatEvent } from './events';
import { branchMenuItem, branchPoint, lineageRows, provisionalLink, type LineageSection } from './lineage';
import { ChatTimeline, type ChatItem } from './timeline.svelte';

let seq = 0;
function ev(kind: string, payload: Record<string, Value> = {}, itemId: string | null = null): SessionEvent {
  seq += 1;
  const variants = ['userPrompt', 'agentText', 'turnCompleted', 'interactionOpened', 'statusChanged'];
  return {
    seq,
    ts: seq * 1000,
    sessionId: 'parent',
    turnId: null,
    itemId,
    kind: variants.includes(kind) ? ({ type: kind } as SessionEvent['kind']) : { type: 'other', value: kind },
    payload,
    source: 'stream',
    raw: null,
  };
}

function timeline(...events: SessionEvent[]): ChatItem[] {
  const t = new ChatTimeline((run) => run());
  t.apply(events.map(chatEvent).filter((e): e is ChatEvent => e !== null));
  t.flush();
  t.settle(false);
  t.flush();
  return t.items;
}

const link = (id: string, patch: Partial<LineageLink> = {}): LineageLink => ({
  sessionId: id,
  title: `Chat ${id}`,
  exists: true,
  archived: false,
  terminal: false,
  upToSeq: 10,
  at: 1_800_000_000_000,
  kind: 'branch',
  ...patch,
});

const section = (l: LineageLink, items: ChatItem[] = []): LineageSection => ({
  link: l,
  items,
  loading: false,
  error: null,
});

describe('the lineage view (W3-12)', () => {
  it('shows each parent’s history above its divider, then the Branched divider', () => {
    const parent = timeline(
      ev('userPrompt', { text: 'remember the word lantern', attachments: [] }, 'u1'),
      ev('agentText', { text: 'Noted.', messageId: 'm1', blockIndex: 0 }),
      ev('turnCompleted', { usage: { input: 1, output: 1 } }),
    );
    const rows = lineageRows([section(link('a'), []), section(link('b'), parent)]);
    const kinds = rows.map((r) => (r.kind === 'lineage' ? `divider:${r.divider.type}` : r.kind));
    expect(kinds[0]).toBe('divider:parent');
    expect(kinds.at(-1)).toBe('divider:branched');
    expect(kinds.filter((k) => k === 'divider:parent')).toHaveLength(2);
    // The parent's rows are its own items, keyed apart from the branch's.
    const own = rows.filter((r) => r.kind !== 'lineage');
    expect(own.length).toBeGreaterThan(1);
    expect(own.every((r) => r.key.startsWith('parent:b:'))).toBe(true);
    const first = own[0];
    expect(first?.kind === 'item' && first.item.kind === 'user' && first.item.text).toBe(
      'remember the word lantern',
    );
    // Keys are unique across the view.
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length);
    const branched = rows.at(-1);
    expect(branched?.kind === 'lineage' && branched.divider).toEqual({
      type: 'branched',
      at: 1_800_000_000_000,
    });
    expect(lineageRows([])).toEqual([]);
  });

  it('leaves the parent’s cards out: nothing here answers the parent', () => {
    const parent = timeline(
      ev('userPrompt', { text: 'run it', attachments: [] }, 'u1'),
      ev('interactionOpened', {
        request: {
          id: 'r1',
          sessionId: 'parent',
          itemId: null,
          kind: { type: 'permission' },
          title: 'Run ls',
          payload: { toolName: 'Bash', input: { command: 'ls' } },
          options: [],
          form: null,
          expiresAt: null,
        },
      }),
    );
    expect(parent.some((i) => i.kind === 'card')).toBe(true);
    const rows = lineageRows([section(link('p'), parent)]);
    expect(rows.some((r) => r.kind === 'item' && r.item.kind === 'card')).toBe(false);
  });

  it('a branch whose lineage is not read yet shows its origin’s divider', () => {
    const l = provisionalLink({
      parent: 'p1',
      parentProfile: 'work1234',
      parentVendorSession: '0b3f6d2e-6a4b-4f2c-9c1e-2d7a8b9c0d1e',
      forkPointSeq: 12,
      parentTitle: 'Fix login bug',
      kind: 'branch',
      at: 5,
      failed: false,
    });
    expect(l).toMatchObject({ sessionId: 'p1', title: 'Fix login bug', exists: true, upToSeq: 12, at: 5 });
  });
});

describe('Branch from here (W3-12)', () => {
  const facts = { readOnly: false, working: false, turnOpen: false, queued: 0 };
  const items = timeline(
    ev('userPrompt', { text: 'first', attachments: [] }, 'u1'),
    ev('turnCompleted', {}),
    ev('userPrompt', { text: 'second', attachments: [] }, 'u2'),
    ev('agentText', { text: 'ok', messageId: 'm2', blockIndex: 0 }),
    ev('turnCompleted', {}),
  );

  it('is offered on the latest message only, once nothing runs or waits after it', () => {
    const point = branchPoint(items, facts);
    expect(point?.itemId).toBe('u2');
    expect(items.find((i) => i.key === point?.key)?.kind).toBe('user');
    for (const patch of [{ readOnly: true }, { working: true }, { turnOpen: true }, { queued: 1 }])
      expect(branchPoint(items, { ...facts, ...patch }), JSON.stringify(patch)).toBeNull();
    expect(branchPoint([], facts)).toBeNull();
  });

  it('waits for the runtime to confirm the message', () => {
    const t = new ChatTimeline((run) => run());
    t.addLocal('not confirmed yet', []);
    expect(branchPoint(t.items, facts)).toBeNull();
  });
});

describe('the chat menu’s Branch chat (W3-12)', () => {
  it('is the same item in every state; it waits for a running turn and needs the runtime', () => {
    const idle = { working: false, busy: false, starting: false };
    expect(branchMenuItem(idle, true)).toEqual({ disabled: false, hint: 'branch.itemHint' });
    expect(branchMenuItem(null, true)).toEqual({ disabled: false, hint: 'branch.itemHint' });
    expect(branchMenuItem({ ...idle, working: true }, true)).toEqual({
      disabled: true,
      hint: 'branch.afterTurn',
    });
    expect(branchMenuItem({ ...idle, busy: true }, true).disabled).toBe(true);
    expect(branchMenuItem({ ...idle, starting: true }, true).disabled).toBe(true);
    expect(branchMenuItem(idle, false).disabled).toBe(true);
  });
});
