// The rows of Search (docs/design/redesign/shell.md 2.9): which match, in which order, and where.

import { describe, expect, it } from 'vitest';
import type { ChatHit, SessionListItem } from '$lib/ipc/client';
import { chat } from '$lib/testing';
import { chatHits, chatRows, commandRows, rank, repeatsTitle, settingRows, wordsOf } from './all';

const title = (c: SessionListItem) => c.session.title;
const ids = (rows: readonly { item: SessionListItem }[]) => rows.map((row) => row.item.session.id);
const named = (id: string, text: string, at = 0, archived = false) =>
  chat(id, 'p1', { title: text, archived }, at);
const hit = (sessionId: string, text: string, from: ChatHit['from'] = 'answer'): ChatHit => ({
  sessionId,
  seq: 3,
  itemId: null,
  from,
  ts: 0,
  parts: [{ text, hit: true }],
});

describe('a label matches', () => {
  it('when every word occurs in it, or in its other words', () => {
    expect(wordsOf('  Resize\tTERMINAL ')).toEqual(['resize', 'terminal']);
    expect(rank('Clamp terminal resize', ['resize', 'term'])).not.toBeNull();
    expect(rank('Clamp terminal resize', ['resize', 'git'])).toBeNull();
    expect(rank('Git', ['commit'], 'commit branch history')).toEqual({ score: 0, match: [] });
    expect(rank('Git', ['gi', 'theme'], 'commit')).toBeNull();
    expect(rank('anything', [])).not.toBeNull();
  });

  it('better at its start than at the start of a word, and there better than inside one', () => {
    const score = (label: string, ...words: string[]) => rank(label, words)?.score ?? -1;
    expect(score('resize it', 'res')).toBeGreaterThan(score('a resize', 'res'));
    expect(score('a resize', 'res')).toBeGreaterThan(score('unresolved', 'res'));
    expect(score('fs_read', 'read')).toBe(score('a read', 'read'));
    // As good as its worst word.
    expect(score('resize unresolved', 'resize', 'solved')).toBe(score('resize unresolved', 'resize', 'olve'));
    expect(score('resize solved', 'resize', 'solved')).toBeGreaterThan(
      score('resize unsolved', 'resize', 'solved'),
    );
  });

  it('at the places that are shown bold, whatever the case and the letters', () => {
    expect(rank('Clamp terminal resize', ['ter', 'cl'])?.match).toEqual([
      [6, 9],
      [0, 2],
    ]);
    // Its first place inside a word gives way to the start of one.
    expect(rank('intern TERMINAL', ['ter'])?.match).toEqual([[7, 10]]);
    expect(rank('İstanbul build', ['build'])?.match).toEqual([[9, 14]]);
    expect(rank('Сборка и Ошибка', ['ошиб'])?.match).toEqual([[9, 13]]);
  });
});

describe('chats', () => {
  const list = [
    named('inside', 'Unresolved imports', 50),
    named('word', 'Fix the resolver', 40),
    named('old', 'Resolve conflicts', 10),
    named('new', 'Resolve conflicts', 30),
    named('gone', 'Resolve', 60, true),
    named('other', 'Port the tray', 70),
  ];

  it('come best first, of equal ones the more recent, the archived ones last', () => {
    expect(ids(chatRows(list, ['resolve'], title))).toEqual(['new', 'old', 'word', 'inside', 'gone']);
  });

  it('are all there, the most recent first, while nothing is typed', () => {
    expect(ids(chatRows(list, [], title))).toEqual(['other', 'inside', 'word', 'new', 'old', 'gone']);
  });

  it('are found by what is written in them, each with its chat', () => {
    const find = (id: string) => list.find((c) => c.session.id === id);
    const { titled, written } = chatHits(
      [],
      [hit('old', 'see the import'), hit('deleted', 'x')],
      find,
      title,
    );
    expect(titled).toEqual([]);
    expect(written.map((row) => row.item.session.id)).toEqual(['old']);
  });

  it('found by their title too, stand there once, with what was written unless it is the title', () => {
    const find = (id: string) => list.find((c) => c.session.id === id);
    const rows = chatRows(list, ['resolve'], title).filter((row) =>
      ['new', 'old', 'word'].includes(row.item.session.id),
    );
    const first = hit('new', 'Resolve conflicts…', 'user');
    const other = hit('old', '…then resolve the last one', 'user');
    const answer = hit('other', 'resolve the tray', 'answer');
    const { titled, written } = chatHits(rows, [first, other, answer], find, title);
    expect(titled.map((row) => [row.item.session.id, row.hit])).toEqual([
      ['new', null],
      ['old', other],
      ['word', null],
    ]);
    expect(written.map((row) => row.hit)).toEqual([answer]);
    expect(repeatsTitle(hit('x', 'resolve  CONFLICTS and more', 'user'), 'Resolve conflicts')).toBe(true);
    expect(repeatsTitle(hit('x', 'resolve', 'user'), 'Resolve conflicts in the…')).toBe(true);
    expect(repeatsTitle(hit('x', 'resolve', 'answer'), 'Resolve')).toBe(false);
    expect(repeatsTitle(hit('x', 'resolve', 'user'), '')).toBe(false);
  });
});

describe('commands and settings', () => {
  it('are found by their words; a better label comes first', () => {
    const commands = [
      { id: 'panel', label: 'Files', words: 'panel' },
      { id: 'find', label: 'Find in files', words: 'search text' },
      { id: 'quit', label: 'Quit', words: 'exit' },
    ];
    const found = (...words: string[]) =>
      commandRows(commands, words, (c) => c.label).map((row) => row.item.id);
    expect(found('file')).toEqual(['panel', 'find']);
    expect(found('search', 'file')).toEqual(['find']);
    expect(found()).toEqual(['panel', 'find', 'quit']);
  });

  it('a setting is found by the name of its section, too', () => {
    const hits = [{ label: 'Appearance' }, { label: 'Theme', words: 'dark' }, { label: 'Updates' }];
    const found = (...words: string[]) =>
      settingRows(
        hits,
        words,
        (h) => h.label,
        (h) => (h.label === 'Updates' ? 'About' : 'Appearance'),
      ).map((row) => row.item.label);
    expect(found('appear')).toEqual(['Appearance', 'Theme']);
    expect(found('theme', 'appearance')).toEqual(['Theme']);
    expect(found('dark')).toEqual(['Theme']);
  });
});
