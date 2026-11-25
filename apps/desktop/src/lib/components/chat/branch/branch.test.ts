// W3-12: the parts of Branch chat that render (the lineage dividers, the sidebar glyph, Branch
// from here on a bubble), and C5 for all of it: a branch runs under the chat's own account,
// and nothing in its UI offers, picks or names another one (source scan and markup).

import type { Component } from 'svelte';
import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import { UserItem } from '$lib/chat/timeline.svelte';
import UserBubble from '$lib/components/chat/rows/UserBubble.svelte';
import LineageDivider from '$lib/components/chat/LineageDivider.svelte';
import { branch } from '$lib/i18n/en/branch';
import type { LineageLink } from '$lib/runtime/types';
import { REFUSAL_CODES, refusalOf } from '$lib/sessions/state';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import { chat } from '$lib/testing';
import BranchGlyph from './BranchGlyph.svelte';
import dialogSource from './BranchDialog.svelte?raw';
import itemSource from './BranchItem.svelte?raw';
import glyphSource from './BranchGlyph.svelte?raw';
import dividerSource from '../LineageDivider.svelte?raw';
import storeSource from '$lib/stores/branch.svelte.ts?raw';
import lineageSource from '$lib/chat/lineage.ts?raw';
import lineageStoreSource from '$lib/stores/lineage.svelte.ts?raw';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const show = (component: Component<any>, props: Record<string, unknown> = {}) =>
  render(SlotHarness, { props: { component, props } }).body;
const text = (html: string) =>
  html
    .replace(/<!--[^>]*-->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Words that offer another account, a switch or a move (the C5 guard's list). */
const ACCOUNT_ACTIONS =
  /another account|other account|switch account|move to|continue in|use account|new chats use|add an account|add account|default for new chats/iu;

const link = (patch: Partial<LineageLink> = {}): LineageLink => ({
  sessionId: 'p1',
  title: 'Fix login bug',
  exists: true,
  archived: false,
  terminal: false,
  upToSeq: 12,
  at: Date.UTC(2026, 10, 22, 14, 3),
  kind: 'branch',
  ...patch,
});

describe('lineage dividers (W3-12)', () => {
  it('name the parent with Open, mark an archived or terminal one, and keep a stub for a deleted one', () => {
    const opened: string[] = [];
    const parent = show(LineageDivider, {
      divider: { type: 'parent', link: link(), loading: false, error: null },
      onOpen: (id: string) => opened.push(id),
    });
    expect(text(parent)).toContain('From “Fix login bug”');
    expect(parent).toContain('aria-label="Open “Fix login bug”"');
    expect(parent).toContain('role="separator"');
    const archived = show(LineageDivider, {
      divider: {
        type: 'parent',
        link: link({ archived: true, terminal: true }),
        loading: false,
        error: null,
      },
    });
    expect(text(archived)).toContain('From “Fix login bug”, a terminal chat · archived');
    expect(archived).not.toContain('<button');
    const gone = show(LineageDivider, {
      divider: { type: 'parent', link: link({ exists: false }), loading: false, error: null },
      onOpen: () => {},
    });
    expect(text(gone)).toContain('Earlier messages were in “Fix login bug”, which was deleted.');
    expect(gone).not.toContain('<button');
    const loading = show(LineageDivider, {
      divider: { type: 'parent', link: link(), loading: true, error: null },
    });
    expect(text(loading)).toContain('Reading the earlier messages…');
    const failed = show(LineageDivider, {
      divider: { type: 'parent', link: link(), loading: false, error: 'database is locked' },
    });
    expect(text(failed)).toContain('could not be read: database is locked');
    const branched = show(LineageDivider, {
      divider: { type: 'branched', at: Date.UTC(2026, 10, 22, 14, 3) },
    });
    expect(text(branched)).toMatch(/^Branched · /u);
    expect(opened).toEqual([]);
  });
});

describe('the sidebar glyph and Branch from here (W3-12)', () => {
  it('marks a branch with its parent in the tooltip and the accessible text', () => {
    const fork = {
      parent: 'p1',
      parentProfile: 'work1234',
      parentVendorSession: '0b3f6d2e-6a4b-4f2c-9c1e-2d7a8b9c0d1e',
      forkPointSeq: 3,
      parentTitle: 'Fix login bug',
      kind: 'branch' as const,
      at: 1,
      failed: false,
    };
    const html = show(BranchGlyph, { item: chat('b1', 'p', { fork }) });
    expect(html).toContain('data-branch-glyph');
    expect(html).toContain('title="Branched from “Fix login bug”"');
    expect(text(html)).toBe('Branched from “Fix login bug”');
    expect(show(BranchGlyph, { item: chat('c1', 'p') })).not.toContain('data-branch-glyph');
    // W4-09's copies get their own mark.
    expect(
      show(BranchGlyph, { item: chat('c2', 'p', { fork: { ...fork, kind: 'account' } }) }),
    ).not.toContain('data-branch-glyph');
  });

  it('offers Branch from here only on the bubble it is given to', () => {
    const item = new UserItem('k1', 1, 'try this', [], false);
    const offered = show(UserBubble, { item, onBranch: () => {} });
    expect(offered).toContain('aria-label="Branch from here"');
    expect(show(UserBubble, { item })).not.toContain('Branch from here');
  });
});

describe('C5: Branch chat offers no account (W3-12)', () => {
  const sources: Record<string, string> = {
    'BranchDialog.svelte': dialogSource,
    'BranchItem.svelte': itemSource,
    'BranchGlyph.svelte': glyphSource,
    'LineageDivider.svelte': dividerSource,
    'stores/branch.svelte.ts': storeSource,
    'stores/lineage.svelte.ts': lineageStoreSource,
    'chat/lineage.ts': lineageSource,
  };

  it('never picks, lists or switches an account', () => {
    const switching =
      /ui\.defaultProfile|pickAccount|setProjectDefault|continueElsewhere|ContinueAccountItem|AccountChip|accounts\.(live|list|views)|profileId:/u;
    for (const [path, source] of Object.entries(sources)) expect(source, path).not.toMatch(switching);
    // The request names the chat and the message, never an account.
    expect(storeSource).toMatch(/sessions\.branch\(request\.sourceId, request\.fromItem, onEvents\)/u);
  });

  it('its words offer no account; the dialog names the chat’s own as text', () => {
    for (const [key, value] of Object.entries(branch.strings))
      expect(value, key).not.toMatch(ACCOUNT_ACTIONS);
    expect(branch.strings['branch.dialog.account']).toBe('It runs under {account}, this chat’s account.');
    expect(dialogSource).toContain("t('branch.dialog.account', { account: prompt.account })");
  });

  it('its refusals are worded and act on nothing but the chat', () => {
    for (const code of ['sourceBusy', 'noTranscript', 'forkFailed', 'branchPointUnavailable']) {
      expect(REFUSAL_CODES).toContain(code);
      const r = refusalOf({ kind: 'refused', code, message: 'detail' });
      expect(r.kind, code).not.toBe('other');
      expect(r.action, code).toBeNull();
      expect(r.title.startsWith('branch.refusal.'), code).toBe(true);
    }
  });
});
