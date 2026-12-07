// Pick lists: the field has the keys, and nothing closes because nothing
// matches; a list that grows as it is scrolled stays where it was scrolled.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { $, all, cleanup, click, focused, measureCuts, press, settle, show } from './dom';
import Picking from './fixtures/Picking.svelte';
import { PickControl } from './pick.svelte';

let seen: string[] = [];
const log = (what: string) => void seen.push(what);
const NAMES = ['session.rs', 'resize.rs', 'off.rs', 'lib.rs'];

beforeEach(() => void (seen = []));
afterEach(cleanup);

const on = () => $('[data-pick-row][aria-selected="true"]').dataset.value;
const highlighted = () => all('[data-pick-row][aria-selected="true"]').map((r) => r.dataset.value);

async function type(text: string): Promise<void> {
  const field =
    document.querySelector<HTMLInputElement>('#field') ?? ($('[role="combobox"]') as HTMLInputElement);
  field.value = text;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
}

describe('a pick list with its own field', () => {
  beforeEach(async () => {
    show(Picking, { log, names: NAMES });
    await click('#trigger');
  });

  it('has the focus in the field, and the first row is highlighted', () => {
    expect(document.activeElement?.getAttribute('role')).toBe('combobox');
    expect(on()).toBe('session.rs');
    const field = document.activeElement as HTMLElement;
    expect(document.getElementById(field.getAttribute('aria-activedescendant') ?? '')?.dataset.value).toBe(
      'session.rs',
    );
    expect(document.getElementById(field.getAttribute('aria-controls') ?? '')?.getAttribute('role')).toBe(
      'listbox',
    );
  });

  it('draws the line over the row that adds from the panel’s one edge to the other', () => {
    // The row stands under what scrolls, not in it, so its line runs through the panel's padding and
    // widens nothing that scrolls: it meets the panel's border as a menu's line does (under glass the
    // inner side of the rim, in the rim's tone).
    const add = $('[data-pick-add]');
    expect([add.parentElement?.getAttribute('role'), add.closest('[data-pick-scroll]')]).toEqual([
      'listbox',
      null,
    ]);
    expect([...add.classList]).toEqual(
      expect.arrayContaining([
        'before:-inset-x-1.5',
        'before:h-px',
        'before:bg-line',
        'glass:before:-inset-x-[3px]',
        'glass:before:bg-rim',
      ]),
    );
  });

  it('moves with the arrows over what can be picked, around the ends, and picks with Enter', async () => {
    await press('ArrowDown');
    expect(on()).toBe('resize.rs');
    await press('ArrowDown');
    expect(on()).toBe('lib.rs');
    await press('ArrowDown');
    expect(on()).toBe('ui.add');
    await press('ArrowDown');
    expect(on()).toBe('session.rs');
    await press('ArrowUp');
    expect(on()).toBe('ui.add');
    await press('Home');
    await press('ArrowDown');
    await press('Enter');
    expect(seen).toEqual(['pick resize.rs']);
  });

  it('takes no row with the Enter that opened it, while that is held', async () => {
    const held = await press('Enter', { repeat: true });
    expect([held.defaultPrevented, seen]).toEqual([true, []]);
    await press('ArrowDown', { repeat: true });
    expect(on()).toBe('resize.rs');
    await press('Enter');
    expect(seen).toEqual(['pick resize.rs']);
  });

  it('goes back to the first row when the text changes, and marks what matches', async () => {
    await press('ArrowDown');
    await type('ib');
    expect(on()).toBe('lib.rs');
    expect($('[data-value="lib.rs"] .font-semibold').textContent).toBe('ib');
  });

  it('says that nothing matches, stays, keeps Esc, and Enter makes a new one', async () => {
    let heard = 0;
    const chat = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !(e.target as Element).closest('[data-own-esc]')) heard++;
    };
    window.addEventListener('keydown', chat);
    await type('nothing like it');
    expect(all('[data-overlay="popover"]')).toHaveLength(1);
    expect($('[data-overlay="popover"]').textContent).toContain('Nothing matches');
    expect(on()).toBe('ui.add');
    // The row that Enter runs is a row of a list that the field points at.
    const field = $('[role="combobox"]');
    const list = document.getElementById(field.getAttribute('aria-controls') ?? '');
    expect(list?.getAttribute('role')).toBe('listbox');
    // A list box holds options and groups of them only: the part of it that scrolls, which takes the
    // focus (not a stop of Tab), is a group (none would be dropped from a box that can take the
    // focus), and the words are an option that cannot be chosen.
    const scroll = list?.querySelector(':scope > [data-pick-scroll]');
    expect([scroll?.getAttribute('role'), scroll?.getAttribute('tabindex')]).toEqual(['group', '-1']);
    const owned = [...(scroll?.children ?? []), ...[...(list?.children ?? [])].filter((el) => el !== scroll)];
    expect(owned.map((el) => el.getAttribute('role'))).toEqual(['option', 'option']);
    const words = list?.querySelector('[aria-live]');
    expect([words?.getAttribute('aria-disabled'), words?.hasAttribute('data-pick-row')]).toEqual([
      'true',
      false,
    ]);
    expect(list?.querySelector('[data-pick-row]')?.id).toBe(field.getAttribute('aria-activedescendant'));
    await press('Enter');
    expect(seen).toEqual(['new']);
    await press('Escape');
    expect(all('[data-overlay="popover"]')).toEqual([]);
    expect(heard).toBe(0);
    window.removeEventListener('keydown', chat);
  });

  it('highlights under the pointer, but not what cannot be picked', async () => {
    $('[data-value="lib.rs"]').dispatchEvent(new PointerEvent('pointermove', { bubbles: true }));
    await settle();
    expect(on()).toBe('lib.rs');
    $('[data-value="off.rs"]').dispatchEvent(new PointerEvent('pointermove', { bubbles: true }));
    await settle();
    expect(on()).toBe('lib.rs');
    await click('[data-value="off.rs"]');
    expect(seen).toEqual([]);
  });

  it('keeps the focus in the field when a row is pressed', async () => {
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    $('[data-value="lib.rs"]').dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
  });

  it('leaves the keys of the text to the field', async () => {
    for (const more of [{ ctrlKey: true }, { shiftKey: true }, { altKey: true }]) {
      const e = await press('ArrowDown', more);
      expect(e.defaultPrevented).toBe(false);
    }
    expect((await press('ArrowDown', { isComposing: true })).defaultPrevented).toBe(false);
    expect((await press('ArrowLeft')).defaultPrevented).toBe(false);
    expect(on()).toBe('session.rs');
  });
});

describe('a pick list of a choice there is now', () => {
  it('opens on it, highlights the first match while a name is typed, and it again without one', async () => {
    show(Picking, { log, names: NAMES, current: 'lib.rs' });
    await click('#trigger');
    expect(on()).toBe('lib.rs');
    await type('s');
    expect(on()).toBe('session.rs');
    await type('');
    expect(on()).toBe('lib.rs');
    await press('Enter');
    expect(seen).toEqual(['pick lib.rs']);
  });

  it('opens on the first row where the choice is none of its rows', async () => {
    show(Picking, { log, names: NAMES, current: 'gone.rs' });
    await click('#trigger');
    expect(on()).toBe('session.rs');
  });
});

describe('a pick list whose rows come later', () => {
  it('says so instead of that nothing matches', async () => {
    show(Picking, { log, names: [], loading: true });
    await click('#trigger');
    expect($('[data-overlay="popover"]').textContent).toContain('Loading…');
    expect($('[data-overlay="popover"]').textContent).not.toContain('Nothing matches');
    // Above the row that adds, in a list box: words that cannot be chosen.
    const words = $('[role="listbox"] [aria-live]');
    expect([words.getAttribute('role'), words.getAttribute('aria-disabled')]).toEqual(['option', 'true']);
    expect(on()).toBe('ui.add');
  });
});

describe('a pick list whose rows could not be read', () => {
  it('holds options only: the reason is one that cannot be chosen, and it describes Try again', async () => {
    show(Picking, { log, names: ['lib.rs'], failed: 'The rest could not be read' });
    await click('#trigger');
    const list = $('[role="listbox"]');
    expect(list.querySelector('[role="alert"]')).toBeNull();
    const why = $('[role="listbox"] [data-pick-failed]');
    expect([why.getAttribute('role'), why.getAttribute('aria-disabled')]).toEqual(['option', 'true']);
    expect(why.textContent?.trim()).toBe('The rest could not be read');
    const again = $('[data-value="ui.tryAgain"]');
    expect(again.getAttribute('aria-describedby')).toBe(why.id);
    // The keys and the pointer pass over the reason, which stands between the rows and Try again.
    await press('ArrowDown');
    expect(on()).toBe('ui.tryAgain');
    await press('ArrowUp');
    expect(on()).toBe('lib.rs');
    await press('ArrowDown');
    expect(on()).toBe('ui.tryAgain');
    why.dispatchEvent(new PointerEvent('pointermove', { bubbles: true }));
    await settle();
    expect(highlighted()).toEqual(['ui.tryAgain']);
    await press('Enter');
    expect(seen).toEqual(['retry']);
  });
});

describe('a pick list whose rows become others in their place', () => {
  const swap = async () => {
    $('#later').click();
    await settle();
  };

  it('highlights the first of them, and Enter takes it', async () => {
    show(Picking, { log, names: ['one', 'two'], later: ['uno', 'dos'] });
    await click('#trigger');
    expect(highlighted()).toEqual(['one']);
    await swap();
    expect(highlighted()).toEqual(['uno']);
    await press('Enter');
    expect(seen).toEqual(['pick uno']);
  });

  it('leaves a row that cannot be picked any more', async () => {
    show(Picking, { log, names: ['one', 'two'], later: ['off', 'two'], off: 'off' });
    await click('#trigger');
    await swap();
    expect(highlighted()).toEqual(['two']);
  });
});

describe('a pick list whose field stands outside', () => {
  const list = () => $('[role="listbox"]');
  /** What opens it takes no focus: a letter in the field, the caret in a word. */
  const open = async () => {
    $('#field').focus();
    $('#toggle').click();
    await settle();
  };

  it('leaves the focus to it, from its first letter to a pick', async () => {
    show(Picking, { log, names: NAMES, outside: true });
    await open();
    expect(focused()).toBe('field');
    expect(list().hasAttribute('tabindex')).toBe(false);
    expect(list().hasAttribute('aria-activedescendant')).toBe(false);
    expect($('#field').getAttribute('aria-controls')).toBe(list().id);
    await type('lib');
    await press('Enter');
    expect(seen).toEqual(['pick lib.rs']);
    expect(focused()).toBe('field');
    await press('Escape');
    expect(all('[data-overlay="popover"]')).toEqual([]);
    expect(focused()).toBe('field');
  });

  it('is driven by it, and takes the keys from it only while it is open', async () => {
    show(Picking, { log, names: NAMES, outside: true, tab: true });
    $('#field').focus();
    await press('ArrowDown');
    expect(seen).toEqual(['key ArrowDown']);
    await open();
    expect(focused()).toBe('field');
    expect($('#field').getAttribute('aria-expanded')).toBe('true');
    await press('ArrowDown');
    expect(on()).toBe('resize.rs');
    await press('Tab');
    expect(seen).toEqual(['key ArrowDown', 'pick resize.rs']);
  });

  it('without a first highlight leaves Enter, Home and End to the field until an arrow asks', async () => {
    show(Picking, { log, names: NAMES, outside: true, highlight: 'none' });
    await open();
    expect(focused()).toBe('field');
    expect(highlighted()).toEqual([]);
    for (const key of ['Enter', 'Home', 'End']) await press(key);
    expect(seen).toEqual(['key Enter', 'key Home', 'key End']);
    $('[data-value="lib.rs"]').dispatchEvent(new PointerEvent('pointermove', { bubbles: true }));
    await settle();
    expect(highlighted()).toEqual([]);
    await press('ArrowDown');
    expect(highlighted()).toEqual(['session.rs']);
    await press('Enter');
    expect(seen.at(-1)).toBe('pick session.rs');
    await type('lib');
    expect(highlighted()).toEqual([]);
  });

  it('gives an arrow back when there is nothing to move to', async () => {
    show(Picking, { log, names: [], outside: true });
    await open();
    await press('ArrowDown');
    expect(seen).toEqual(['key ArrowDown']);
  });
});

describe('a pick list of names from a repository or a folder', () => {
  it('shows what a name hides as tokens, also in the part that matches', async () => {
    show(Picking, { log, names: ['invoice\u202etxt.exe', 'a\u200bb.rs'] });
    await click('#trigger');
    expect($('[data-value="invoice\u202etxt.exe"]').textContent?.replace(/\s+/g, '')).toBe(
      'invoice⟨U+202E⟩txt.exe',
    );
    await type('e\u202et');
    expect($('[data-value="invoice\u202etxt.exe"] .font-semibold').textContent?.trim()).toBe('e⟨U+202E⟩t');
    expect(all('[data-value="a\u200bb.rs"]')).toEqual([]);
  });
});

describe('a pick row with what was found in it', () => {
  /** What a cut line shows: its words, then the ellipsis where it has one; the hidden part not. */
  const shown = (el: HTMLElement): string =>
    [...el.childNodes]
      .map((child) =>
        child instanceof HTMLElement && child.classList.contains('mark')
          ? '\u2026'
          : child instanceof HTMLElement && child.classList.contains('hidden-part')
            ? ''
            : (child.textContent ?? ''),
      )
      .join('');

  it('cuts its name and its second line with the ellipsis against a word, the found words apart (remark 31)', async () => {
    // 13 places of 7 px in a row: 12 characters and the ellipsis.
    measureCuts((el) => (el.closest('[data-pick-row]') ? 13 * 7 : 1000));
    show(Picking, {
      log,
      names: ['session and its resize.rs'],
      said: [{ text: 'the ' }, { text: 'session', class: 'font-medium' }, { text: ' resized' }],
    });
    await click('#trigger');
    await type('session');
    const [name, said] = all('[data-value="session and its resize.rs"] [data-cut-text]');
    if (!name || !said) throw new Error('no name or second line');
    // "session and " fits; its space goes.
    expect([name.dataset.cut, shown(name)]).toEqual(['end', 'session and\u2026']);
    expect(name.querySelector('.font-semibold')?.textContent?.trim()).toBe('session');
    expect(name.dataset.tip).toBe('session and its resize.rs');
    expect([said.dataset.cut, shown(said)]).toEqual(['end', 'the session\u2026']);
    expect(said.querySelector('.font-medium')?.textContent?.trim()).toBe('session');
    expect(said.textContent?.replace(/\s+/gu, ' ').trim()).toBe('the session resized');
  });
});

describe('a pick list whose rows grow as its end comes near', () => {
  it('stays where it was scrolled; new text brings its first row into sight again', async () => {
    const list = document.createElement('div');
    const rows = (...values: string[]) =>
      list.append(
        ...values.map((value) => {
          const el = document.createElement('div');
          Object.assign(el.dataset, { pickRow: '', value });
          return el;
        }),
      );
    rows('main', 'task/a');
    document.body.append(list);
    const top = vi.fn();
    list.scrollTo = top;
    const control = new PickControl();
    const unmount = control.mount(list) as () => void;
    expect([control.active, top.mock.calls.length]).toEqual(['main', 1]);
    rows('task/b', 'task/c');
    await settle();
    expect([control.active, top.mock.calls.length]).toEqual(['main', 1]);
    control.typed();
    expect(top).toHaveBeenCalledTimes(2);
    unmount();
  });
});
