// Which views stay mounted while another tab shows, across the tabs of a set and across projects.

import { describe, expect, it } from 'vitest';
import type { TabKind, TabRef } from '$lib/layout/strip';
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
    expect(at(git)).toEqual(['chat', 'git:p1', 'file:a']);
    expect(at(inbox)).toEqual(['chat', 'git:p1', 'file:a', 'inbox']);
    expect(at(a)).toEqual(['chat', 'git:p1', 'file:a']);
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

  it('keep the chat that headed the set behind New chat', () => {
    const kept = new KeptViews();
    const fresh = tab('new', 'new');
    expect(ids(kept.mounted({ active: fresh, tabs: [fresh], all: [], keptChat: chat }))).toEqual([
      'new',
      'chat',
    ]);
  });
});
