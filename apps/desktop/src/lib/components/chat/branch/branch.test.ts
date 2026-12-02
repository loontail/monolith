// The parts of Fork that render (the lineage dividers, Fork from here in a bubble's
// menu; Fork in the chat menu runs on the click), and hard constraint 5 for all of it: a
// fork runs under the chat's own account, and nothing in its UI offers, picks or names another one
// (source scan and markup).

import type { Component } from 'svelte';
import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import { AccountMoveItem, UserItem } from '$lib/chat/timeline.svelte';
import UserBubble from '$lib/components/chat/rows/UserBubble.svelte';
import ChatDivider from '$lib/components/chat/rows/ChatDivider.svelte';
import { chat as chatWords } from '$lib/i18n/en/chat';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import menuSource from '../header/ChatMenu.svelte?raw';
import dividerSource from '../rows/ChatDivider.svelte?raw';
import bubbleSource from '../rows/UserBubble.svelte?raw';
import storeSource from '$lib/stores/branch.svelte.ts?raw';
import actionsSource from '$lib/stores/chatActions.svelte.ts?raw';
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

/** Words that offer another account, a switch or a move (the hard constraint 5 guard's list). */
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

describe('lineage dividers', () => {
  it('name the parent as a link to it, and keep a stub for a deleted one', () => {
    const opened: string[] = [];
    const parent = show(ChatDivider, { divider: branched(), onOpen: (id: string) => opened.push(id) });
    // One line: the fork's sign, the words, the title, the time after a dot.
    expect(text(parent)).toMatch(/^Forked from Fix login bug · \S/u);
    expect(parent).toContain('lucide-git-fork');
    expect(parent).toContain('data-divider-time');
    expect(parent).toContain('whitespace-nowrap');
    expect(parent).not.toContain('wrap-anywhere');
    // Its link is a control, so the row is no separator (whose children are presentational).
    expect(parent).not.toContain('role="separator"');
    expect(parent).toContain('<button');
    // Its title is cut with its ellipsis against its words.
    expect(parent).toMatch(/<button[^>]*data-divider-link[^>]*>\s*<span[^>]*data-cut-text/u);
    const gone = show(ChatDivider, { divider: branched({ exists: false }), onOpen: () => {} });
    expect(text(gone)).toMatch(/^Forked from Fix login bug · \S/u);
    expect(gone).not.toContain('<button');
    // A summary's start names its chat the same way, without the fork's sign or a time.
    const handed = show(ChatDivider, { divider: { ...branched(), kind: 'handedFrom' }, onOpen: () => {} });
    expect(text(handed)).toBe('Handed off from Fix login bug');
    expect(handed).not.toContain('lucide-git-fork');
    const failed = show(ChatDivider, {
      divider: { kind: 'parent', title: 'Fix login bug', error: 'database is locked' },
      onOpen: () => {},
    });
    expect(text(failed)).toContain('Fix login bug could not be read: database is locked');
    expect(opened).toEqual([]);
  });

  it('name a chat the window has as its row does, a gone one by the title it had', () => {
    const name = (id: string) => (id === 'p1' ? 'Fork of Fix login bug' : null);
    const known = show(ChatDivider, { divider: branched(), onOpen: () => {}, name });
    expect(text(known)).toMatch(/^Forked from Fork of Fix login bug · \S/u);
    const gone = show(ChatDivider, { divider: branched({ exists: false }), onOpen: () => {}, name });
    expect(text(gone)).toMatch(/^Forked from Fix login bug · \S/u);
  });

  it('a move to another account is the same line: its time after a dot, then its Undo', () => {
    const item = new AccountMoveItem('m1', 3, 'Work', 'Personal', Date.UTC(2026, 10, 22, 14, 3));
    const undoable = show(ChatDivider, {
      divider: { kind: 'moved', item },
      onOpen: () => {},
      onUndo: () => {},
    });
    expect(text(undoable)).toMatch(/^Continued in Personal · \S/u);
    expect(undoable).toContain('data-divider-time');
    expect(undoable.indexOf('data-divider-time')).toBeLessThan(undoable.indexOf('data-undo-move'));
    expect(undoable).toContain('data-undo-move');
    item.undoable = false;
    const plain = show(ChatDivider, { divider: { kind: 'moved', item }, onOpen: () => {}, onUndo: () => {} });
    // Its time, and nothing after it.
    expect(text(plain)).toMatch(/^Continued in Personal · [^·]*\d$/u);
    expect(plain).toContain('data-divider-time');
    expect(plain).not.toContain('data-undo-move');
  });
});

describe('Fork from here', () => {
  it('is an item of the bubble’s menu, with the fork’s mark, only where the bubble is given it', () => {
    expect(bubbleSource).toMatch(
      /\{#if onFork\}\s*<ContextMenu\.Item icon=\{GitFork\} onselect=\{onFork\}>\{t\('user\.fork'\)\}/u,
    );
    const item = new UserItem('k1', 1, 'try this', [], false);
    expect(show(UserBubble, { item, onFork: () => {} })).toContain('try this');
  });
});

describe('hard constraint 5: Fork chat offers no account', () => {
  const sources: Record<string, string> = {
    'header/ChatMenu.svelte': menuSource,
    'ChatDivider.svelte': dividerSource,
    'UserBubble.svelte': bubbleSource,
    'stores/branch.svelte.ts': storeSource,
    'stores/chatActions.svelte.ts': actionsSource,
    'stores/lineage.svelte.ts': lineageStoreSource,
    'chat/lineage.ts': lineageSource,
  };

  it('never picks, lists or switches an account', () => {
    const switching =
      /pickAccount|linkAccount|accounts\.(live|list|views|resolve|openLink|signInAgain)|AccountMenu|AccountChip|profileId:/u;
    for (const [path, source] of Object.entries(sources)) expect(source, path).not.toMatch(switching);
    // The request names the chat and the message, never an account.
    expect(storeSource).toMatch(/sessions\.branch\(request\.sourceId, request\.fromItem, onEvents\)/u);
  });

  it('its words offer no account', () => {
    for (const key of ['divider.forked', 'user.fork', 'chat.actionError'] as const)
      expect(chatWords.strings[key], key).not.toMatch(ACCOUNT_ACTIONS);
    // The menu's Fork asks nothing: no text, no account; the chat's own runs it.
    expect(actionsSource).toMatch(/fromItem,\s*text: '',/u);
  });
});
