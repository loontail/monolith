// What rows, cards and bars are and say: a row is a button when it
// does something and plain when not, and nothing is said by colour alone.

import { createRawSnippet, type Component } from 'svelte';
import { render } from 'svelte/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  AddRow,
  Bar,
  BarRow,
  CardList,
  DetailRow,
  FileRow,
  ItemRow,
  KeyValueRow,
  KidRow,
  LogRow,
  MasterRow,
  NavRow,
  PageRow,
  SettingRow,
  Switch,
  TreeLines,
  TreeRow,
  type ItemRowProps,
  type TreeRowProps,
} from '.';
import Nested from './fixtures/Nested.svelte';
import Settings from './fixtures/Settings.svelte';
import { Clock, Gauge, Link2, Plus } from './icons';
import { fileIcons } from './icons/files/load.svelte';
import { ADD_PX, LABEL_PX, listPx, rowsPx } from './menu/look';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const show = (component: Component<any>, props: Record<string, unknown>): string =>
  render(component, { props }).body.replace(/<!--[\s\S]*?-->/g, '');
/** The attributes of the first tag that has `what` in it; `''` is its name. */
function tag(html: string, what = ''): Record<string, string> {
  const tags = [...html.matchAll(/<([a-z]+)((?:\s+[\w:-]+(?:="[^"]*")?)*)\s*\/?>/g)];
  const found = tags.find((m) => m[0].includes(what));
  const of = [...(found?.[2] ?? '').matchAll(/([\w:-]+)(?:="([^"]*)")?/g)];
  return { '': found?.[1] ?? '', ...Object.fromEntries(of.map((m) => [m[1], m[2] ?? ''])) };
}
const text = (html: string) =>
  html
    .replace(/="[^"]*"/g, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const classes = (html: string, what = '') => (tag(html, what).class ?? '').split(' ');
const children = createRawSnippet(() => ({ render: () => '<i>child</i>' }));
const nothing = () => undefined;

describe('a row', () => {
  it('is a button only where it does something', () => {
    expect(tag(show(ItemRow, { title: 'One', onclick: nothing }))['']).toBe('button');
    expect(tag(show(ItemRow, { title: 'One' }))['']).toBe('div');
    expect(tag(show(KidRow, { title: 'One', onclick: nothing }))['']).toBe('button');
    expect(tag(show(KidRow, { title: 'One' }))['']).toBe('div');
    expect(tag(show(SettingRow, { label: 'One', onclick: nothing }))['']).toBe('button');
    expect(tag(show(SettingRow, { label: 'One' }))['']).toBe('div');
    for (const html of [
      show(FileRow, { status: 'M', name: 'a.rs', onclick: nothing }),
      show(NavRow, { label: 'One', onclick: nothing }),
      show(MasterRow, { label: 'One', onclick: nothing }),
      show(AddRow, { label: 'One', onclick: nothing }),
    ])
      expect(html).toContain('<button');
  });

  it('that is a button shows the focus inside its card', () => {
    for (const html of [
      show(ItemRow, { title: 'One', onclick: nothing }),
      show(KidRow, { title: 'One', onclick: nothing }),
      show(SettingRow, { label: 'One', onclick: nothing }),
      show(FileRow, { status: 'M', name: 'a.rs', onclick: nothing }),
      show(NavRow, { label: 'One', onclick: nothing }),
      show(MasterRow, { label: 'One', onclick: nothing }),
      show(AddRow, { label: 'One', onclick: nothing }),
    ])
      expect(classes(html, '<button')).toContain('focus-inset');
  });

  it('says that it is the current one, and keeps its fill under the pointer', () => {
    const rows = [
      show(ItemRow, { title: 'One', selected: true, onclick: nothing }),
      show(KidRow, { title: 'One', selected: true, onclick: nothing }),
      show(NavRow, { label: 'One', selected: true, onclick: nothing }),
      show(MasterRow, { label: 'One', selected: true, onclick: nothing }),
    ];
    for (const html of rows) {
      expect(tag(html)['aria-current']).toBeTruthy();
      // The chosen plate (or band) under glass, the surface's chosen tone without it.
      expect(
        classes(html).some((c) => c === 'row-chosen' || c === 'band-chosen' || c === 'bg-selected'),
      ).toBe(true);
      expect(classes(html)).not.toContain('over:bg-hover');
      expect(classes(html)).not.toContain('row-hover');
    }
    const file = show(FileRow, { status: 'M', name: 'a.rs', selected: true, onclick: nothing });
    expect(tag(file, '<button')['aria-current']).toBe('true');
    expect(classes(file)).not.toContain('row-hover');
  });

  it('that cannot be used says why and stays reachable', () => {
    for (const html of [
      show(ItemRow, { title: 'One', why: 'Set by your organization', onclick: nothing }),
      show(NavRow, { label: 'One', why: 'Set by your organization', onclick: nothing }),
      show(MasterRow, { label: 'One', why: 'Set by your organization', onclick: nothing }),
      show(AddRow, { label: 'One', why: 'Set by your organization', onclick: nothing }),
    ]) {
      const row = tag(html, '<button');
      expect(row['aria-description']).toBe('Set by your organization');
      expect(row['aria-disabled']).toBe('true');
      expect(row).not.toHaveProperty('disabled');
    }
  });

  it('that is a button holds no other control: one press would use both', () => {
    for (const inner of ['item', 'nav', 'setting', 'field'])
      expect(() => show(Nested, { inner }), inner).toThrow(/one press would use both/);
    expect(show(Nested, { inner: 'plain' }).match(/<button/g)).toHaveLength(2);
  });

  it('that adds has its plus in a setting icon’s column, or one as wide as the marks over it', () => {
    const lead = (html: string) => classes(html, 'place-items-center').filter((c) => c.startsWith('w-'));
    expect(lead(show(AddRow, { label: 'One', onclick: nothing }))).toEqual(['w-4.5']);
    expect(lead(show(AddRow, { label: 'One', lead: 26, onclick: nothing }))).toEqual(['w-control-sm']);
  });

  it('that runs shows it and is not used', () => {
    const rows = [
      show(ItemRow, { title: 'One', busy: true, mark: 'done', onclick: nothing }),
      show(ItemRow, { title: 'One', busy: true, icon: Clock, onclick: nothing }),
      show(ItemRow, { title: 'One', busy: true, onclick: nothing }),
      show(ItemRow, { title: 'One', busy: true, leading: children, onclick: nothing }),
      show(AddRow, { label: 'One', busy: true, onclick: nothing }),
      show(MasterRow, { label: 'One', busy: true, mark: 'needsYou', onclick: nothing }),
      show(MasterRow, { label: 'One', busy: true, add: true, onclick: nothing }),
    ];
    for (const html of rows) {
      expect(html.match(/class="spinner/g)).toHaveLength(1);
      expect(tag(html, '<button')).toMatchObject({ 'aria-busy': 'true', 'aria-disabled': 'true' });
      // In the place of its mark or icon, so the words do not move.
      expect(html).not.toContain('data-mark');
    }
    expect(rows[1]?.match(/<svg/g) ?? []).toHaveLength(rows[0]?.match(/<svg/g)?.length ?? 0);
    expect(show(ItemRow, { title: 'One', mark: 'done', onclick: nothing })).not.toContain('spinner');
  });

  it('of a changed file is pressed as every row of a list is, and holds its body as a button of its own', () => {
    const html = show(FileRow, { status: 'M', name: 'a.rs', added: 1, onclick: nothing });
    expect(classes(html)).toContain('row-press');
    expect(tag(html, 'data-row-open')['']).toBe('button');
  });

  it('keeps a file’s counts at its edge, its extra buttons over its end under the pointer, nothing moving', () => {
    const edit = { label: 'Edit', icon: Plus, onclick: nothing };
    const plain = show(FileRow, { status: 'M', name: 'a.rs', added: 1, onclick: nothing });
    const hidden = show(FileRow, { status: 'M', name: 'a.rs', added: 1, extra: edit, onclick: nothing });
    const shown = show(FileRow, { status: 'M', name: 'a.rs', added: 1, action: edit, onclick: nothing });
    const both = show(FileRow, {
      status: 'M',
      name: 'a.rs',
      added: 1,
      action: edit,
      extra: edit,
      onclick: nothing,
    });
    const end = ['[--end:var(--row-x,var(--space-card))]', 'pr-(--end)'];
    expect(classes(plain, '<button')).toEqual(expect.arrayContaining(end));
    // As the plain row at rest and under the pointer: no room comes or goes.
    for (const html of [hidden, both])
      expect(
        classes(html, '<button').filter((c) => /(^|:)(w|pr|pl|px)-/u.test(c) && c.includes('hover')),
      ).toEqual([]);
    expect(classes(hidden, '<button')).toEqual(expect.arrayContaining(end));
    expect(classes(hidden)).not.toContain('pr-act-in');
    expect(classes(shown, '<button')).toContain('pr-1');
    expect(classes(shown)).toContain('pr-act-in');
    // The extra buttons stand over the row's end, before the action, seen under the pointer and the
    // keys and clipped away whole at rest (never only made clear); the counts take no room of theirs
    // and give way to them unseen, the words fade out before them, from as far as they reach, unless
    // they end before the fade (`data-over-clear`, fadeUnder.dom.test.ts): then they keep their
    // sharpness, which a mask takes.
    for (const [html, at, over] of [
      [hidden, 'right-1', '--over: calc(34px - var(--end));'],
      [both, 'right-[calc(var(--space-control)+var(--space-act-in))]', '--over: 26px;'],
    ] as const) {
      const extras = classes(html, 'absolute');
      expect(extras).toEqual(
        expect.arrayContaining([
          'absolute',
          at,
          '[clip-path:inset(50%)]',
          'group-hover/row:[clip-path:none]',
          'group-has-focus-visible/row:[clip-path:none]',
        ]),
      );
      expect(extras).not.toContain('opacity-0');
      expect(classes(html, 'data-row-counts')).toEqual(
        expect.arrayContaining(['group-hover/row:opacity-0', 'group-has-focus-visible/row:opacity-0']),
      );
      expect(classes(html, 'data-row-counts')).not.toContain('text-right');
      expect(tag(html, 'data-row-counts').style).toBeUndefined();
      expect(classes(html, 'fade-under')).toEqual(
        expect.arrayContaining([
          'not-data-over-clear:group-hover/row:fade-under',
          'not-data-over-clear:group-has-focus-visible/row:fade-under',
        ]),
      );
      expect(
        classes(html, 'fade-under').filter(
          (c) => c.includes('fade-under') && !c.startsWith('not-data-over-clear:'),
        ),
      ).toEqual([]);
      expect(tag(html, 'fade-under').style).toBe(over);
      // What is measured: the name and the folder in it, not the counts that give way.
      expect(tag(html, 'data-row-words')['data-row-words']).toBe('');
      expect(tag(html, 'fade-under')['data-row-words']).toBeUndefined();
    }
    expect(classes(plain, 'data-row-counts')).not.toContain('group-hover/row:opacity-0');
    expect(plain).not.toContain('fade-under');
    // A row with nothing to count has no counts, as without extra buttons.
    const bare = show(FileRow, { status: 'A', name: 'a.png', binary: true, extra: edit, onclick: nothing });
    expect(bare).not.toContain('data-row-counts');
  });

  it('shows names as text, whatever they are', () => {
    const hostile = '<img src=x onerror=alert(1)>';
    for (const html of [
      show(ItemRow, { title: hostile, detail: hostile, source: hostile, value: hostile }),
      show(KidRow, { title: hostile, value: hostile }),
      show(SettingRow, { label: hostile, detail: hostile, value: hostile }),
      show(KeyValueRow, { name: hostile, value: hostile }),
      show(BarRow, { name: hostile, source: hostile, percent: 3, value: hostile }),
      show(FileRow, { status: 'R', from: hostile, name: hostile, path: hostile, onclick: nothing }),
      show(LogRow, { time: hostile, kind: hostile, text: hostile }),
      show(NavRow, { label: hostile, onclick: nothing }),
      show(MasterRow, { label: hostile, detail: hostile, onclick: nothing }),
      show(PageRow, { icon: Gauge, label: hostile, detail: hostile, value: hostile, onclick: nothing }),
      show(BarRow, { name: hostile, percent: 3, value: hostile, onclick: nothing }),
      show(TreeRow, { depth: 0, kind: 'file', name: hostile }),
      show(CardList, { label: hostile, hint: hostile, children }),
      show(Bar, { inset: 'panel', title: hostile, subtitle: hostile }),
    ])
      // Escaped in text; in an attribute a `<` does nothing. The one picture is the type's icon.
      expect(
        html
          .replace(/="[^"]*"/g, '')
          .replace(/<img src alt width height draggable aria-hidden class data-file-icon\/>/g, ''),
      ).not.toContain('<img');
  });
});

describe('an item', () => {
  const item = (props: Partial<ItemRowProps>) => show(ItemRow, { title: 'issue-tracker', ...props });

  it('has its mark by name, its source, second line, value and status', () => {
    const html = item({
      mark: 'needsYou',
      source: 'project',
      detail: 'Sign in again',
      value: '48k',
      status: { text: 'off', tone: 'muted' },
    });
    expect(tag(html, 'data-mark')).toMatchObject({ 'data-mark': 'needsYou', 'aria-label': 'Needs you' });
    expect(text(html)).toBe('issue-tracker project Sign in again 48k off');
  });

  it('is as high as what it holds: one line, two, or a compact one', () => {
    // Its sides a card's, or those a card that is no card gives its rows (`--row-x`).
    expect(classes(item({}))).toEqual(
      expect.arrayContaining(['min-h-row-card', 'px-(--row-side)', 'py-card-y']),
    );
    expect(classes(item({}))).toContain('[--row-side:var(--row-x,var(--space-card))]');
    expect(classes(item({}))).not.toContain('glass:[--row-side:var(--row-x,14px)]');
    expect(classes(item({ detail: 'x' }))).not.toContain('min-h-row-card');
    expect(classes(item({ detail: 'x' }))).toEqual(expect.arrayContaining(['min-h-row-card-2', 'py-card-y']));
    expect(classes(item({ size: 'compact', detail: 'x' }))).toContain('min-h-row-card');
    // In a popover's list (webi): a menu's row, its words as the popover's, the icon in a column as
    // wide as it is (16).
    expect(classes(item({ size: 'popover' }))).toEqual(
      expect.arrayContaining(['min-h-row', 'ps-row-x', 'pe-row-end', 'text-base']),
    );
    expect(classes(item({ size: 'popover' }))).not.toContain('px-(--row-side)');
    expect(item({ size: 'popover', icon: Clock })).toContain('w-4');
    expect(item({ size: 'popover', icon: Clock })).toContain('width="16"');
    expect(item({ size: 'compact', icon: Clock })).toContain('w-4');
  });

  it('has an icon or a mark of its own in the place of the state', () => {
    expect(item({ icon: Clock })).toContain('<svg');
    expect(item({ leading: children, mark: 'done' })).not.toContain('data-mark');
  });
});

describe('a kid', () => {
  it('stands 26 px further in for every level, its mark on the words of the row above', () => {
    const padding = (level: number) =>
      /padding-left: calc\(var\(--row-side\) \+ (\d+)px\)/.exec(show(KidRow, { title: 'One', level }))?.[1];
    expect([1, 2, 3].map(padding)).toEqual(['26', '52', '78']);
  });

  it('has a corner of its own level, a bar for every level that goes on, and none after the last', () => {
    const lines = (props: Record<string, unknown>) => {
      const html = show(TreeLines, props);
      // How far past the row's side (`--row-side`) each stands.
      const at = (what: string) =>
        [
          ...html.matchAll(
            new RegExp(
              `class="${what}[^"]*" style="left: ?calc\\(var\\(--row-side, 13px\\) \\+ (\\d+)px\\)`,
              'g',
            ),
          ),
        ].map((m) => Number(m[1]));
      return { bars: at('bar'), corners: at('corner') };
    };
    expect(lines({ level: 1, bars: [], last: false })).toEqual({ bars: [7], corners: [7] });
    expect(lines({ level: 1, bars: [], last: true })).toEqual({ bars: [], corners: [7] });
    expect(lines({ level: 3, bars: [true, false], last: false })).toEqual({ bars: [7, 59], corners: [59] });
    const html = show(TreeLines, { level: 1, bars: [], last: true });
    expect(tag(html)['aria-hidden']).toBe('true');
    // No box in the row, whose gap would move the mark and the name.
    expect(classes(html)).toEqual(['contents']);
  });
});

describe('a setting', () => {
  it('names the control in it by its label, and describes it by its second line', () => {
    const html = show(Settings, {});
    const idOf = (words: string) => new RegExp(`id="([^"]+)"[^>]*>\\s*${words}<`).exec(html)?.[1];
    const label = idOf('Stay signed in');
    const detail = idOf('Cookies are kept when the app closes');
    expect(label).toBeTruthy();
    expect(detail).toBeTruthy();
    expect(tag(html, 'role="switch"')).toMatchObject({
      'aria-labelledby': label,
      'aria-describedby': detail,
    });
    expect(tag(html, '<input')['aria-labelledby']).toBe(idOf('Server'));
    // One with a name of its own keeps it.
    expect(tag(html, 'role="radiogroup"')['aria-label']).toBe('How to pull');
  });

  it('leaves a control with a name of its own alone', () => {
    const own = tag(show(Switch, { checked: true, label: 'Own' }));
    expect(own).toMatchObject({ 'aria-label': 'Own', 'aria-checked': 'true' });
    expect(own).not.toHaveProperty('aria-labelledby');
  });
});

describe('a value', () => {
  it('stands beside its name, with its children after it', () => {
    expect(text(show(KeyValueRow, { name: 'Tokens', value: '48.1k', children }))).toBe('Tokens 48.1k child');
  });

  it('of a bar is in the number and in the meter', () => {
    const html = show(BarRow, { name: 'Messages', percent: 14, value: '22.1k' });
    expect(tag(html, 'role="meter"')).toMatchObject({ 'aria-label': 'Messages', 'aria-valuenow': '14' });
    expect(text(html)).toBe('Messages 22.1k');
    expect(show(BarRow, { name: 'Skills', percent: null, value: '2.1k' })).not.toContain('meter');
    const titled = show(BarRow, { name: 'Messages', percent: 14, value: '22.1k', title: '22,140 tokens' });
    expect(tag(titled)['data-tip']).toBe('22,140 tokens');
  });
});

describe('a changed file', () => {
  it('says what happened to it, where it is, and how many lines', () => {
    const html = show(FileRow, {
      status: 'R',
      from: 'old.rs',
      name: 'new.rs',
      path: 'src',
      added: 3,
      removed: 1,
      onclick: nothing,
    });
    const letter = tag(html, 'role="img"');
    expect(letter['aria-label']).toBe('Renamed');
    expect(letter['data-tip']).toMatch(/old\.rs.*new\.rs/);
    expect(text(html)).toBe('R new.rs src +3 −1');
  });

  it('that is binary or only renamed has no counts', () => {
    const binary = show(FileRow, { status: 'M', name: 'a.png', binary: true, added: 1, onclick: nothing });
    expect(text(binary)).toBe('M a.png');
    const renamed = show(FileRow, { status: 'R', name: 'b', added: 0, removed: 0, onclick: nothing });
    expect(text(renamed)).toBe('R b');
  });

  it('has its action beside it, not inside it', () => {
    const html = show(FileRow, {
      status: 'M',
      name: 'a.rs',
      action: { label: 'Stage', icon: Plus, why: 'A merge is running', onclick: nothing },
      onclick: nothing,
    });
    expect(html.match(/<button/g)).toHaveLength(2);
    expect(html.indexOf('</button>')).toBeLessThan(html.lastIndexOf('<button'));
    expect(tag(html, 'aria-label="Stage"')['aria-description']).toBe('A merge is running');
  });

  it('in a grid is a row that is selected, named in full, with its button and action in cells', () => {
    const action = { label: 'Stage', icon: Plus, onclick: nothing };
    const props = { status: 'M', name: 'a.rs', path: 'src', added: 3, action, onclick: nothing } as const;
    const label = 'a.rs, src, modified, 3 added';
    const html = show(FileRow, { ...props, grid: true, selected: true, label });
    expect(tag(html)).toMatchObject({ role: 'row', 'aria-selected': 'true', 'aria-label': label });
    expect(html.match(/role="gridcell"/g)).toHaveLength(2);
    // The button is named by what it shows, so its name holds its visible words.
    expect(tag(html, '<button')['aria-label']).toBeUndefined();
    expect(tag(html, '<button')['aria-current']).toBeUndefined();
    const plain = show(FileRow, { ...props, label });
    expect([tag(plain).role, tag(plain)['aria-label']]).toEqual([undefined, undefined]);
    expect(plain).not.toContain('gridcell');
    expect(tag(plain, '<button')['aria-label']).toBeUndefined();
  });

  it('without an action has its counts as far from the edge as the letter', () => {
    const plain = show(FileRow, { status: 'M', name: 'a.rs', added: 3, onclick: nothing });
    expect(classes(plain, '<button')).toEqual(
      expect.arrayContaining([
        'pl-[var(--row-x,var(--space-card))]',
        '[--end:var(--row-x,var(--space-card))]',
        'pr-(--end)',
      ]),
    );
    expect(classes(plain)).not.toContain('pr-act-in');
    const action = { label: 'Stage', icon: Plus, onclick: nothing };
    const acts = show(FileRow, { status: 'M', name: 'a.rs', added: 3, action, onclick: nothing });
    expect(classes(acts, '<button')).not.toContain('pr-(--end)');
    expect(classes(acts)).toContain('pr-act-in');
  });
});

describe('a log line', () => {
  it('gives its tone to the text alone', () => {
    const html = show(LogRow, { time: '19:40', kind: 'hook', text: 'failed', tone: 'error' });
    const toned = [...html.matchAll(/<span[^>]*text-error[^>]*>([\s\S]*?)<\/span>/g)];
    expect(toned.map((m) => text(m[1] as string))).toEqual(['failed']);
  });
});

describe('a place', () => {
  it('says its keys to a screen reader and in its tooltip, not as part of the row', () => {
    const html = show(NavRow, { label: 'Search', keys: 'Ctrl K', onclick: nothing });
    expect(tag(html)['aria-keyshortcuts']).toBe('Control+K');
    expect(tag(html)['data-tip']).toBe('Search');
    expect(tag(html)['data-tip-keys']).toBeDefined();
    expect(html).not.toContain('<kbd');
    expect(text(html)).toBe('Search');
    // Without keys it has no tooltip of its own: its words say it, and whole where they are cut.
    expect(tag(show(NavRow, { label: 'Search', onclick: nothing }))['data-tip']).toBeUndefined();
  });

  it('counts only where there is something to count', () => {
    expect(text(show(NavRow, { label: 'Inbox', count: 2, onclick: nothing }))).toBe('Inbox 2');
    expect(text(show(NavRow, { label: 'Inbox', count: 0, onclick: nothing }))).toBe('Inbox');
  });

  it('of a list is higher, and the row that adds one is lower', () => {
    expect(classes(show(MasterRow, { label: 'Claude', onclick: nothing }))).toContain('min-h-row-2');
    expect(classes(show(MasterRow, { add: true, label: 'Link account', onclick: nothing }))).toContain(
      'min-h-10',
    );
  });

  it('of a list that opens is a menu row: the chosen one checked, not filled, and no ring under the keys', () => {
    const chosen = show(MasterRow, { label: 'atlas', selected: true, menu: true, onclick: nothing });
    const row = classes(chosen, '<button');
    expect(row).toContain('min-h-row');
    expect(row).not.toContain('bg-selected');
    expect(row).not.toContain('focus-inset');
    expect(row).toContain('keys:focus-visible:bg-hover');
    expect(chosen).toContain('lucide-check');
    expect(show(MasterRow, { label: 'atlas', menu: true, onclick: nothing })).not.toContain('lucide-check');
    // The row that adds stands under a line of its own where rows stand before it.
    const add = show(MasterRow, {
      add: true,
      menu: true,
      line: true,
      label: 'Add project',
      onclick: nothing,
    });
    expect(add.indexOf('aria-hidden="true"')).toBeLessThan(add.indexOf('<button'));
    expect(classes(add, '<button')).toContain('text-muted');
    const alone = show(MasterRow, { add: true, menu: true, label: 'Link account', onclick: nothing });
    expect(alone.slice(0, alone.indexOf('<button'))).not.toContain('aria-hidden="true"');
  });

  it('of a menu: a list as high as some of them ends at the foot of the last', () => {
    expect(rowsPx(1)).toBe(30);
    expect(rowsPx(8)).toBe(8 * 30 + 7 * 2);
    expect(ADD_PX).toBe(6 + 1 + 6 + 30);
    expect(LABEL_PX).toBe(6 + 18 + 4);
    expect(listPx({ rows: 8 })).toBe(rowsPx(8));
    // The project list: the words of its group, eight rows, then two rows that add under one line.
    expect(listPx({ rows: 8, labels: 1, adds: 2 })).toBe(28 + 254 + 43 + 2 + 30);
  });
});

describe('a tree row', () => {
  // The icons of types are a chunk of their own: in, every row draws its picture.
  beforeAll(async () => {
    await vi.waitFor(() => expect(fileIcons()).not.toBeNull());
  });

  const row = (props: Partial<TreeRowProps>) =>
    show(TreeRow, { depth: 1, kind: 'file', name: 'lib.rs', ...props });

  it('is a tree item with its level; only a folder is open or closed', () => {
    expect(tag(row({}))).toMatchObject({ role: 'treeitem', 'aria-level': '2', 'aria-selected': 'false' });
    expect(tag(row({}))).not.toHaveProperty('aria-expanded');
    expect(tag(row({ kind: 'folder' }))['aria-expanded']).toBe('false');
    expect(tag(row({ kind: 'folder', open: true }))['aria-expanded']).toBe('true');
    expect(tag(row({})).style).toContain('padding-left: 23px');
  });

  it('that is selected has the colour of the text, unless its status or Git gives it another', () => {
    expect(classes(row({}))).toContain('text-fg');
    expect(classes(row({ selected: true }))).toContain('text-fg');
    expect(classes(row({ selected: true, status: 'M' }))).toContain('text-change-mod');
    // What Git ignores is faint, on the chosen plate the secondary: the faintest does not read there.
    expect(classes(row({ ignored: true }))).toContain('text-faint');
    expect(classes(row({ selected: true, ignored: true }))).toContain('text-muted');
  });

  it('draws its chevron in the colour of a row, not of its status, and dims what Git ignores', () => {
    // The chevron's place is the first span; the icon is its type's picture.
    const chevron = (html: string) => classes(html, '<span');
    expect(chevron(row({ kind: 'folder', status: 'M' }))).toContain('text-fg');
    expect(chevron(row({ kind: 'folder' }))).toContain('text-fg');
    expect(chevron(row({ kind: 'folder', ignored: true }))).toContain('text-faint');
    expect(classes(row({ kind: 'folder', ignored: true }), 'data-file-icon')).toContain('opacity-50');
    expect(classes(row({ kind: 'folder' }), 'data-file-icon')).not.toContain('opacity-50');
  });

  it('shows the icon of its name, a folder its open one while open', () => {
    const icon = (html: string) => tag(html, 'data-file-icon')['data-file-icon'];
    expect(icon(row({ name: 'lib.rs' }))).toBe('rust');
    expect(icon(row({ kind: 'folder', name: 'src' }))).toBe('folder-src');
    expect(icon(row({ kind: 'folder', name: 'src', open: true }))).toBe('folder-src-open');
  });

  it('draws an icon it is given in the colour of a row', () => {
    expect(classes(row({ icon: Link2, status: 'M' }), 'width="16"')).toContain('text-fg');
  });

  it('shows the state of a file as a letter and that of a folder as a dot, both by name', () => {
    expect(tag(row({ status: 'M' }), 'role="img"')['aria-label']).toBe('Modified');
    const folder = row({ kind: 'folder', status: 'A' });
    expect(tag(folder, 'role="img"')['aria-label']).toBe('Changed inside');
    expect(classes(folder, 'role="img"')).toContain('bg-change-add');
    expect(tag(row({ dirty: true, status: 'M' }), 'role="img"')['aria-label']).toBe('Unsaved');
  });

  it('has a field in the place of its name while it is renamed', () => {
    expect(text(row({ edit: children, status: 'M' }))).toBe('child');
  });

  it('shows what a name hides as tokens, so a name cannot reorder or hide its letters', () => {
    expect(text(row({ name: 'invoice\u202etxt.exe' }))).toBe('invoice⟨U+202E⟩txt.exe');
    expect(text(row({ name: 'a\u200bb' }))).toBe('a⟨U+200B⟩b');
  });
});

describe('a card', () => {
  it('is a region named by its label; without a label it has none', () => {
    const html = show(CardList, { label: 'Working', hint: 'tokens', children });
    const id = tag(html)['aria-labelledby'];
    expect(html).toContain(`id="${id}"`);
    expect(text(html)).toBe('Working tokens child');
    expect(tag(show(CardList, { children }))).not.toHaveProperty('aria-labelledby');
  });

  it('that folds is closed by its label, which says so', () => {
    const open = show(CardList, { label: 'MCP servers', fold: true, mark: 'needsYou', children });
    expect(tag(open, 'aria-expanded')['aria-expanded']).toBe('true');
    expect(open).toContain(`id="${tag(open, 'aria-expanded')['aria-controls']}"`);
    expect(open).toContain('aria-label="Needs you"');
    const closed = show(CardList, { label: 'MCP servers', fold: true, open: false, children });
    expect(tag(closed, 'aria-expanded')['aria-expanded']).toBe('false');
    expect(tag(closed, 'aria-expanded')).not.toHaveProperty('aria-controls');
    expect(text(closed)).toBe('MCP servers');
  });

  it('keeps its rows while it is read again, with a spinner beside its label', () => {
    const html = show(CardList, { label: 'Branches', busy: true, children });
    expect(html).toContain('class="spinner');
    expect(show(CardList, { label: 'Branches', children })).not.toContain('spinner');
    expect(text(html)).toBe('Branches child');
  });

  it('has no line between a row and what is unfolded under it', () => {
    expect(tag(show(DetailRow, { children }))).toHaveProperty('data-attached');
  });
});

describe('a bar', () => {
  it('is a pane’s head, 44 px high with no line of its own; `line` asks for its foot line', () => {
    const bar = show(Bar, { inset: 'chat', title: 'One' });
    expect(classes(bar)).toContain('h-bar');
    expect(classes(bar)).not.toEqual(expect.arrayContaining([expect.stringMatching(/^border/)]));
    expect(tag(bar)).toHaveProperty('data-pane-head');
    expect(tag(bar)).not.toHaveProperty('data-line');
    expect(tag(show(Bar, { inset: 'file', line: true }))).toHaveProperty('data-line');
  });

  it('cuts its title and its folder with their ellipses against their words', () => {
    const html = show(Bar, { inset: 'file', title: 'session.rs', subtitle: 'crates/runtime/src' });
    expect(html.match(/data-cut-text/gu)).toHaveLength(2);
  });
});

describe('a menu’s line', () => {
  it('over the master list’s row that adds spans the box it scrolls in, and the panel’s padding where that box takes it in', () => {
    const html = show(MasterRow, {
      menu: true,
      add: true,
      line: true,
      label: 'Add project',
      onclick: nothing,
    });
    const line = classes(html.replaceAll('&amp;', '&'));
    // A negative margin in a box that scrolls without the padding would widen it: it scrolls sideways.
    expect(line).toEqual(
      expect.arrayContaining([
        'h-px',
        'bg-line',
        'mx-0',
        '[[data-menu-scroll]_&]:-mx-[calc(var(--space-inset)-1px)]',
      ]),
    );
    expect(line).not.toContain('-mx-[calc(var(--space-inset)-1px)]');
  });
});

describe('the words of a row that may not fit', () => {
  /** The texts cut with their ellipsis against their words, in order (CutText, CutParts). */
  const cuts = (html: string) =>
    [...html.matchAll(/<span[^>]*data-cut-text[^>]*>([\s\S]*?)<\/span>/g)].map((m) => text(m[1] ?? ''));

  it('are each cut with the ellipsis against them, not by the browser after a space (remark 31)', () => {
    const page = show(PageRow, { icon: Gauge, label: 'Usage', detail: '42k of 200k', onclick: nothing });
    expect(cuts(page)).toEqual(['Usage', '42k of 200k']);
    const stacked = show(ItemRow, {
      title: 'Explore',
      detail: 'Reading files',
      value: '0:29',
      valueNote: '12k tokens',
    });
    expect(cuts(stacked)).toEqual(['Explore', 'Reading files', '0:29', '12k tokens']);
    const inline = show(ItemRow, { title: 'Explore', value: '0:29', valueNote: '12k tokens' });
    expect(cuts(inline).at(-1)).toBe('0:29 · 12k tokens');
    expect(tag(inline, 'data-value')).toHaveProperty('data-cut-text');
    expect(cuts(show(BarRow, { name: 'Messages', source: 'project', percent: 14, value: '22.1k' }))).toEqual([
      'Messages',
      'project',
    ]);
  });
});

describe('a row that opens a page, and a bar row that does', () => {
  it('is a button with a chevron; a page row has its line, its meter and its figure', () => {
    const html = show(PageRow, {
      icon: Gauge,
      label: 'Usage',
      detail: '42k of 200k',
      meter: { value: 21, tone: 'muted' },
      value: '21%',
      onclick: nothing,
    });
    expect(tag(html)['']).toBe('button');
    expect(text(html)).toBe('Usage 42k of 200k 21%');
    expect(tag(html, 'role="meter"')).toMatchObject({ 'aria-valuenow': '21', 'aria-label': 'Usage' });
    expect(html).toContain('lucide-chevron-right');
    expect(show(PageRow, { icon: Gauge, label: 'Log', onclick: nothing })).not.toContain('role="meter"');
  });

  it('a bar row that opens a page is a button with a chevron; one that opens its detail says so', () => {
    expect(tag(show(BarRow, { name: 'Messages', percent: 50, value: '22.1k' }))['']).toBe('div');
    const page = show(BarRow, { name: 'Messages', percent: 50, value: '22.1k', onclick: nothing });
    expect(tag(page)['']).toBe('button');
    expect(page).toContain('lucide-chevron-right');
    expect(page).not.toContain('aria-expanded');
    const detail = show(BarRow, {
      name: 'pdf',
      percent: 20,
      value: '0.5k',
      onclick: nothing,
      expanded: true,
    });
    expect(tag(detail)).toMatchObject({ '': 'button', 'aria-expanded': 'true' });
    expect(detail).not.toContain('lucide-chevron-right');
  });
});
