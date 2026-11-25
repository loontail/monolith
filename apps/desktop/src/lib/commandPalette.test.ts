import { describe, expect, it } from 'vitest';
import { filterToken, isSearch, matchesChat, matchesWords, parseQuery } from './commandPalette';
import { chat } from './testing';

describe('parseQuery', () => {
  it('splits words and filter tokens', () => {
    expect(parseQuery('')).toEqual({ words: [], filters: [] });
    expect(parseQuery('  Fix LOGIN  ')).toEqual({ words: ['fix', 'login'], filters: [] });
    expect(parseQuery('account:Work state:needs-you bug')).toEqual({
      words: ['bug'],
      filters: [
        { key: 'account', value: 'work' },
        { key: 'state', value: 'needs-you' },
      ],
    });
    expect(parseQuery('project:"web app" is:archived')).toEqual({
      words: [],
      filters: [
        { key: 'project', value: 'web app' },
        { key: 'is', value: 'archived' },
      ],
    });
  });

  it('treats unknown keys as words and ignores a token still being typed', () => {
    expect(parseQuery('http://x foo:bar')).toEqual({ words: ['http://x', 'foo:bar'], filters: [] });
    expect(parseQuery('account: ')).toEqual({ words: [], filters: [] });
    expect(parseQuery('project:"unterminated')).toEqual({
      words: [],
      filters: [{ key: 'project', value: 'unterminated' }],
    });
    expect(isSearch(parseQuery(''))).toBe(false);
    expect(isSearch(parseQuery('is:archived'))).toBe(true);
  });

  it('quotes values with spaces', () => {
    expect(filterToken('account', 'Work')).toBe('account:Work');
    expect(filterToken('project', 'web app')).toBe('project:"web app"');
    expect(parseQuery(filterToken('project', 'web app')).filters).toEqual([
      { key: 'project', value: 'web app' },
    ]);
  });
});

describe('matchesChat', () => {
  const ctx = { projectName: () => 'Web App' };
  const live = chat('a', 'p', {
    title: 'Fix the login form',
    status: { state: 'blocked', kind: 'question' },
  });
  const archived = chat('b', 'p', { title: 'Old login work', archived: true });
  const background = chat('c', 'p', { title: 'Nightly run', status: { state: 'background' } });
  const match = (q: string, item = live) => matchesChat(item, parseQuery(q), ctx);

  it('matches words against the title and project', () => {
    expect(match('login')).toBe(true);
    expect(match('LOGIN form')).toBe(true);
    expect(match('web')).toBe(true);
    expect(match('logout')).toBe(false);
    expect(matchesWords('Theme: Light', ['light', 'theme'])).toBe(true);
  });

  it('applies filter tokens', () => {
    expect(match('account:work')).toBe(true);
    expect(match('account:home')).toBe(false);
    expect(match('state:needs-you')).toBe(true);
    expect(match('state:working')).toBe(false);
    expect(match('vendor:claude')).toBe(true);
    expect(match('vendor:codex')).toBe(false);
    expect(match('project:"web app" login')).toBe(true);
    expect(match('project:other')).toBe(false);
    expect(match('is:background')).toBe(false);
    expect(match('is:background', background)).toBe(true);
  });

  it('shows archived chats only with is:archived', () => {
    expect(match('login', archived)).toBe(false);
    expect(match('is:archived login', archived)).toBe(true);
    expect(match('is:archived', live)).toBe(false);
  });
});
