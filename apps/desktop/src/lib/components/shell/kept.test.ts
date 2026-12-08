// Which views stay mounted while another tab shows, across the tabs of a set and across projects.

import { describe, expect, it } from 'vitest';
import type { TabKind, TabRef } from '$lib/layout/strip';
import centre from './CenterArea.svelte?raw';
import { KeptViews } from './kept';
import { KEPT_VIEWS, TABS } from './registry';

const tab = (kind: TabKind, id: string, projectId = 'p1'): TabRef => ({
  id,
  kind,
  title: '',
  projectId,
  ...(kind === 'chat' ? { chatId: 'c1' } : {}),
});
const ids = (tabs: readonly TabRef[]) => tabs.map((t) => t.id);

describe('kept views', () => {
  const chat = tab('chat', 'chat');
  const git = tab('git', 'git:p1');
  const a = tab('file', 'file:a');
  const b = tab('file', 'file:b');
  const inbox = tab('inbox', 'inbox');

  it('are Git’s and a file’s, and the head chat’s always', () => {
    expect(TABS.file.keep).toBe('recent');
    expect(TABS.git.keep).toBe('recent');
    expect(TABS.chat.keep).toBe('always');
    expect(TABS.inbox.keep).toBe('never');
  });

  it('keep a file’s view (its Blame) and Git’s while another tab of the set shows', () => {
    const kept = new KeptViews();
    const tabs = [chat, git, a, b, inbox];
    const at = (active: TabRef) => {
      kept.shown(active);
      return ids(kept.mounted({ active, tabs, all: tabs.slice(1), keptChat: null }));
    };
    // Never shown: nothing to keep.
    expect(at(chat)).toEqual(['chat']);
    expect(at(a)).toEqual(['chat', 'file:a']);
    expect(at(git)).toEqual(['chat', 'file:a', 'git:p1']);
    expect(at(inbox)).toEqual(['chat', 'file:a', 'git:p1', 'inbox']);
    expect(at(a)).toEqual(['chat', 'file:a', 'git:p1']);
  });

  it('keep their place among the others: a view moved in the page would lose its scroll', () => {
    const kept = new KeptViews();
    const own = [chat, git, a];
    const other = { ...chat, projectId: 'p2', chatId: 'c2' };
    const all = [git, a];
    const at = (active: TabRef, tabs: readonly TabRef[]) => {
      kept.shown(active);
      return ids(kept.mounted({ active, tabs, all, keptChat: null }));
    };
    at(git, own);
    expect(at(a, own)).toEqual(['chat', 'git:p1', 'file:a']);
    // Another project's set, whose recency puts the file first: nothing moves.
    expect(at(other, [other])).toEqual(['chat', 'git:p1', 'file:a']);
    // The strip's order changed: nothing moves either.
    expect(at(git, [chat, a, git])).toEqual(['chat', 'git:p1', 'file:a']);
  });

  it('keep the views of another project’s set across a switch, and forget a closed tab', () => {
    const kept = new KeptViews();
    const other = tab('git', 'git:p2', 'p2');
    const own = [chat, git];
    kept.shown(other);
    kept.shown(git);
    const all = [git, other];
    expect(ids(kept.mounted({ active: git, tabs: own, all, keptChat: null }))).toEqual([
      'chat',
      'git:p1',
      'git:p2',
    ]);
    // The other project's Git closed.
    expect(ids(kept.mounted({ active: git, tabs: own, all: [git], keptChat: null }))).toEqual([
      'chat',
      'git:p1',
    ]);
    // It is not brought back by opening a tab of that id again before it shows.
    expect(ids(kept.mounted({ active: git, tabs: own, all, keptChat: null }))).toEqual(['chat', 'git:p1']);
  });

  it(`keep ${KEPT_VIEWS} at most, the one on screen among them, the latest first`, () => {
    const kept = new KeptViews();
    const files = Array.from({ length: KEPT_VIEWS + 2 }, (_, i) => tab('file', `file:${i}`));
    const tabs = [chat, ...files];
    for (const f of files) kept.shown(f);
    const last = files.at(-1) as TabRef;
    const shown = ids(kept.mounted({ active: last, tabs, all: files, keptChat: null }));
    expect(shown).toHaveLength(KEPT_VIEWS + 1);
    expect(shown).not.toContain('file:0');
    expect(shown).not.toContain('file:1');
  });

  it('keep the view that stays through a press’s frame where it was, its tab gone from the strip', () => {
    const kept = new KeptViews();
    const tabs = [chat, git, inbox];
    kept.shown(git);
    expect(ids(kept.mounted({ active: inbox, tabs, all: [git], keptChat: null }))).toEqual([
      'chat',
      'git:p1',
      'inbox',
    ]);
    // A press chose Git: the Inbox left the strip, its view stays for that frame, in its place.
    const left = [chat, git];
    expect(ids(kept.mounted({ active: inbox, tabs: left, all: [git], keptChat: null, held: inbox }))).toEqual(
      ['chat', 'git:p1', 'inbox'],
    );
    expect(ids(kept.mounted({ active: git, tabs: left, all: [git], keptChat: null }))).toEqual([
      'chat',
      'git:p1',
    ]);
  });

  it('keep the chat that headed the set behind New chat', () => {
    const kept = new KeptViews();
    const fresh = tab('new', 'new');
    expect(ids(kept.mounted({ active: fresh, tabs: [fresh], all: [], keptChat: chat }))).toEqual([
      'new',
      'chat',
    ]);
  });
});

describe('a kept view while another tab shows', () => {
  it('is skipped by the engine (no style, layout or paint), but kept as it was laid out', () => {
    // Both kinds of view panel take the same classes and are inert; `display: none` would take
    // their layout and their scroll down with them.
    expect(centre).toMatch(/const HIDDEN = '[^']*\binvisible\b[^']*\[content-visibility:hidden\][^']*'/u);
    expect(centre.match(/class=\{cn\('absolute inset-0', !on && HIDDEN\)\}/gu)).toHaveLength(2);
    expect(centre.match(/inert=\{!on\}/gu)).toHaveLength(2);
  });
});
