// W3-02c: the `/` menu over the 96-command fixture (the runtime's `commandsChanged` payload,
// parsed as the chat parses it): grouped by source, fuzzy on name, aliases and description,
// recently sent commands first, terminal-only commands hidden; a pick only fills the draft.

import { readFileSync } from 'node:fs';
import { render } from 'svelte/server';
import { afterEach, describe, expect, it } from 'vitest';
import SlashMenu from '$lib/components/composer/SlashMenu.svelte';
import PromptBox from '$lib/components/composer/PromptBox.svelte';
import {
  COMMANDS_96,
  COMMAND_COUNTS,
  FIXTURE_SKILLS,
  MENU_COMMANDS,
  TERMINAL_ONLY,
} from '$lib/dev/mocks/commands';
import type { Value } from '$lib/ipc/client';
import type { SessionEvent } from '$lib/runtime/types';
import {
  commandOrigin,
  commandPrefix,
  noteRecent,
  pickSlash,
  sentCommand,
  slashMatches,
  slashMenu,
  type SlashOptions,
} from './composer';
import { chatEvent, type SlashCommand } from './events';
import { RecentCommands } from './recentCommands.svelte';

const event = (kind: string, payload: Record<string, Value>): SessionEvent => ({
  seq: 1,
  ts: 10,
  sessionId: 's1',
  turnId: null,
  itemId: null,
  kind: { type: 'other', value: kind } as SessionEvent['kind'],
  payload,
  source: 'stream',
  raw: null,
});

/** The fixture as the chat holds it after `commandsChanged`. */
function fixture(): SlashCommand[] {
  const e = chatEvent(event('commandsChanged', { commands: COMMANDS_96 }));
  if (e?.type !== 'commands') throw new Error('no commands event');
  return e.commands;
}

const commands = fixture();
const opts = (more: SlashOptions = {}): SlashOptions => ({
  hidden: TERMINAL_ONLY,
  skills: FIXTURE_SKILLS,
  ...more,
});
const names = (rows: readonly Value[]) => rows.map((r) => (r as { name: string }).name);

describe('the `/` menu groups the 96 fixture commands by source (W3-02c)', () => {
  it('lists all 96, each once, in its group, groups in order and names sorted', () => {
    expect(commands).toHaveLength(100);
    const menu = slashMenu(commands, '', opts());
    expect(menu.matches).toHaveLength(96);
    expect(menu.more).toBe(0);
    expect(new Set(menu.matches.map((m) => m.name))).toEqual(new Set(names(MENU_COMMANDS)));
    expect(menu.sections.map((s) => [s.group, s.items.length])).toEqual([
      ['custom', COMMAND_COUNTS.custom],
      ['plugin', COMMAND_COUNTS.plugin],
      ['account', COMMAND_COUNTS.account],
      ['mcpPrompt', COMMAND_COUNTS.mcpPrompt],
      ['builtin', COMMAND_COUNTS.builtin],
    ]);
    for (const section of menu.sections) {
      expect(section.items.every((i) => i.origin === section.group)).toBe(true);
      const sorted = [...section.items].map((i) => i.name).sort((a, b) => a.localeCompare(b));
      expect(section.items.map((i) => i.name)).toEqual(sorted);
    }
  });

  it('renders the groups as an ARIA listbox with labelled groups and 96 options', () => {
    const view = slashMenu(commands, '', opts());
    const html = render(SlashMenu, {
      props: {
        view,
        active: 0,
        listId: 'l',
        optionId: (i: number) => `o-${i}`,
        onHover: () => {},
        onPick: () => {},
      },
    }).body;
    expect(html.match(/role="option"/gu)).toHaveLength(96);
    expect(html.match(/role="group"/gu)).toHaveLength(5);
    for (const label of [
      'Yours and this project’s',
      'Plugins',
      'From your account',
      'MCP prompts',
      'Built-in',
    ])
      expect(html).toContain(label);
    // Ids run across the groups, so aria-activedescendant names any row.
    expect(html).toContain('id="o-0"');
    expect(html).toContain('id="o-95"');
    expect(html).toMatch(/id="o-0"[^>]*aria-selected="true"/u);
    // A namespace is faint, the argument hint and the aliases show.
    expect(html).toMatch(/\/issue-kit:<\/span>triage-plus/u);
    expect(html).toContain('[instructions]');
    expect(html).toContain('also /reset, /new');
  });

  it('lists the real CLI’s 57 commands, each once (V1, a1-control:2; F12)', () => {
    const url = new URL('../../../../../fixtures/claude/2.1.331/stream/a1-control.ndjson', import.meta.url);
    const reply = JSON.parse(readFileSync(url, 'utf8').split('\n')[1] ?? '') as {
      line: { response: { response: { commands: Record<string, Value>[] } } };
    };
    const real = reply.line.response.response.commands;
    const e = chatEvent(event('commandsChanged', { commands: real as Value }));
    if (e?.type !== 'commands') throw new Error('no commands event');
    const menu = slashMenu(e.commands, '', {});
    expect(real).toHaveLength(57);
    expect(menu.matches.map((m) => m.name).sort()).toEqual(names(real).sort());
    expect(menu.sections.map((s) => s.group)).toContain('builtin');
  });

  it('takes the runtime’s origin, else the same name rules, else init’s skills', () => {
    expect(commandOrigin({ name: 'clear', builtin: true })).toBe('builtin');
    expect(commandOrigin({ name: 'mcp__docs__lookup' })).toBe('mcpPrompt');
    expect(commandOrigin({ name: 'anthropic-skills:pdf' })).toBe('account');
    expect(commandOrigin({ name: 'ship:tag' })).toBe('plugin');
    expect(commandOrigin({ name: 'standup' }, new Set(['standup']))).toBe('custom');
    expect(commandOrigin({ name: 'compact' })).toBe('other');
    expect(commandOrigin({ name: 'review', origin: 'custom' })).toBe('custom');
    expect(commandPrefix('issue-kit:triage')).toBe('issue-kit:');
    expect(commandPrefix('mcp__plugin_issue-kit_tracker__board')).toBe('mcp__plugin_issue-kit_tracker__');
    expect(commandPrefix('clear')).toBe('');
  });

  it('keeps the 200-row cap across groups (CU-10)', () => {
    const many = Array.from({ length: 230 }, (_, i) => ({
      name: `kit${i % 3}:cmd-${String(i).padStart(3, '0')}`,
      description: null,
      argumentHint: null,
    }));
    const menu = slashMenu([...many, ...commands], '', opts());
    expect(menu.matches).toHaveLength(200);
    expect(menu.more).toBe(230 + 96 - 200);
  });
});

describe('the `/` menu finds a command by what it does (W3-02c)', () => {
  it('a description word finds its command', () => {
    expect(slashMatches(commands, 'spreadsheet', opts())[0]).toBe('anthropic-skills:xlsx');
    expect(slashMatches(commands, 'flame', opts())).toContain('perf-kit:flamegraph');
    expect(slashMatches(commands, 'secrets', opts())[0]).toBe('sec-kit:secrets-scan');
    // "deployment" is only in descriptions: the checklist and the rollback.
    expect(slashMatches(commands, 'deployment', opts())).toEqual(['deploy-check', 'ship:rollback']);
  });

  it('ranks the name first: exact, then prefixes, then fuzzy, then descriptions', () => {
    expect(slashMatches(commands, 'review', opts()).slice(0, 2)).toEqual(['review', 'security-review']);
    // The plugin's own part counts as a prefix.
    expect(slashMatches(commands, 'triage', opts()).slice(0, 3)).toEqual([
      'triage',
      'issue-kit:triage',
      'issue-kit:triage-plus',
    ]);
    // Characters in order: "gtst" is gen-tests.
    expect(slashMatches(commands, 'gtst', opts())[0]).toBe('test-kit:gen-tests');
    expect(slashMatches(commands, 'zzzz', opts())).toEqual([]);
    // No noise: not across the namespace ("kit:migration"), not inside a word ("strings").
    expect(slashMatches(commands, 'tri', opts())).toEqual([
      'triage',
      'issue-kit:triage',
      'issue-kit:triage-plus',
    ]);
  });

  it('an alias finds its command and says so; the pick inserts the name', () => {
    const menu = slashMenu(commands, 'reset', opts());
    expect(menu.matches[0]).toMatchObject({ name: 'clear', alias: 'reset' });
    expect(pickSlash('/reset', menu.matches[0]?.name ?? '')).toEqual({ text: '/clear ', caret: 7 });
    expect(slashMenu(commands, 'checkpoint', opts()).matches[0]?.name).toBe('rewind');
  });

  it('a query puts the group of the best match first', () => {
    const menu = slashMenu(commands, 'pdf', opts());
    expect(menu.sections[0]?.group).toBe('account');
    expect(menu.matches[0]?.name).toBe('anthropic-skills:pdf');
  });
});

describe('recently used commands come first (W3-02c)', () => {
  afterEach(() => {
    globalThis.localStorage?.clear();
  });

  it('leads the menu with the latest, and lists each command once', () => {
    const recents = ['ship:release', 'compact', 'gone-command', 'anthropic-skills:pdf'];
    const menu = slashMenu(commands, '', opts({ recents }));
    expect(menu.sections[0]).toMatchObject({ group: 'recent' });
    expect(menu.sections[0]?.items.map((i) => i.name)).toEqual([
      'ship:release',
      'compact',
      'anthropic-skills:pdf',
    ]);
    expect(menu.matches).toHaveLength(96);
    expect(menu.matches.filter((m) => m.name === 'compact')).toHaveLength(1);
  });

  it('still comes first under a query that names it', () => {
    const menu = slashMenu(commands, 're', opts({ recents: ['security-review'] }));
    expect(menu.matches[0]?.name).toBe('security-review');
    expect(menu.sections[0]).toMatchObject({ group: 'recent' });
    // A recent command the query does not name stays out.
    expect(slashMatches(commands, 'pdf', opts({ recents: ['compact'] }))).not.toContain('compact');
  });

  it('records the command a send starts with, by name or alias, latest first', () => {
    expect(sentCommand('/compact keep the API notes', commands)).toBe('compact');
    expect(sentCommand('/reset', commands)).toBe('clear');
    expect(sentCommand('/nope', commands)).toBeNull();
    expect(sentCommand('please /compact', commands)).toBeNull();
    expect(noteRecent(['a', 'b', 'c'], 'b')).toEqual(['b', 'a', 'c']);
    expect(noteRecent(['a', 'b'], 'c', 2)).toEqual(['c', 'a']);
    const recent = new RecentCommands();
    recent.clear();
    recent.note('/ship:tag v1.2', commands);
    recent.note('hello there', commands);
    recent.note('/reset', commands);
    expect(recent.list).toEqual(['clear', 'ship:tag']);
  });
});

describe('terminal-only commands are hidden (W3-02c)', () => {
  it('never lists init’s terminal commands, also when typed in full', () => {
    const shown = slashMatches(commands, '', opts());
    for (const name of TERMINAL_ONLY) {
      expect(commands.some((c) => c.name === name)).toBe(true);
      expect(shown).not.toContain(name);
      expect(slashMatches(commands, name, opts())).not.toContain(name);
    }
    // Without the init list they would show (the list comes from init, not from a guess).
    expect(slashMatches(commands, 'vim', {})).toContain('vim');
  });

  it('the box takes the hidden list and stays a combobox (CU-22)', () => {
    const html = render(PromptBox, {
      props: {
        value: '',
        commands,
        hiddenCommands: TERMINAL_ONLY,
        skills: FIXTURE_SKILLS,
        placeholder: 'x',
        label: 'Message to Claude Code',
        canSend: false,
        onInput: () => {},
        onSend: () => {},
      },
    }).body;
    expect(html).toMatch(/<textarea[^>]*role="combobox"/u);
  });
});
