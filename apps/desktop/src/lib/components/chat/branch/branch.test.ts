// W3-12: the parts of Branch chat that render (the lineage dividers, Branch from here in a
// bubble's menu), and C5 for all of it: a branch runs under the chat's own account,
// and nothing in its UI offers, picks or names another one (source scan and markup).

import type { Component } from 'svelte';
import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import { UserItem } from '$lib/chat/timeline.svelte';
import UserBubble from '$lib/components/chat/rows/UserBubble.svelte';
import ChatDivider from '$lib/components/chat/rows/ChatDivider.svelte';
import { chat as chatWords } from '$lib/i18n/en/chat';
import { branch } from '$lib/i18n/en/branch';
import { REFUSAL_CODES, refusalOf } from '$lib/sessions/state';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import dialogSource from './BranchDialog.svelte?raw';
import itemSource from './BranchItem.svelte?raw';
import dividerSource from '../rows/ChatDivider.svelte?raw';
import bubbleSource from '../rows/UserBubble.svelte?raw';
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

const branched = (patch: Record<string, unknown> = {}) => ({
  kind: 'branched',
  sessionId: 'p1',
  title: 'Fix login bug',
  exists: true,
  at: Date.UTC(2026, 10, 22, 14, 3),
  ...patch,
});

describe('lineage dividers (W3-12)', () => {
  it('name the parent as a link to it, and keep a stub for a deleted one', () => {
    const opened: string[] = [];
    const parent = show(ChatDivider, { divider: branched(), onOpen: (id: string) => opened.push(id) });
    expect(text(parent)).toMatch(/^Branched from Fix login bug ?, /u);
    expect(parent).toContain('role="separator"');
    expect(parent).toContain('<button');
    const gone = show(ChatDivider, { divider: branched({ exists: false }), onOpen: () => {} });
    expect(text(gone)).toMatch(/^Branched from Fix login bug, /u);
    expect(gone).not.toContain('<button');
    const failed = show(ChatDivider, {
      divider: { kind: 'parent', title: 'Fix login bug', error: 'database is locked' },
      onOpen: () => {},
    });
    expect(text(failed)).toContain('Fix login bug could not be read: database is locked');
    expect(opened).toEqual([]);
  });
});

describe('Branch from here (W3-12)', () => {
  it('is an item of the bubble’s menu, only where the bubble is given it', () => {
    expect(bubbleSource).toMatch(
      /\{#if onBranch\}\s*<ContextMenu\.Item onselect=\{onBranch\}>\{t\('user\.branch'\)\}/u,
    );
    const item = new UserItem('k1', 1, 'try this', [], false);
    expect(show(UserBubble, { item, onBranch: () => {} })).toContain('try this');
  });
});

describe('C5: Branch chat offers no account (W3-12)', () => {
  const sources: Record<string, string> = {
    'BranchDialog.svelte': dialogSource,
    'BranchItem.svelte': itemSource,
    'ChatDivider.svelte': dividerSource,
    'UserBubble.svelte': bubbleSource,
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
    for (const key of ['divider.branched', 'user.branch'] as const)
      expect(chatWords.strings[key], key).not.toMatch(ACCOUNT_ACTIONS);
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
