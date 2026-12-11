// How the controls behave: what a press, a key and a refusal do. The
// walk with a real keyboard through the gallery is scripts/ui/design.mjs.

import { createRawSnippet, flushSync, mount, tick, unmount, type Component } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  Button,
  Checkbox,
  Chips,
  ChoiceTiles,
  Field,
  FieldToggle,
  FilePick,
  FolderField,
  fullText,
  IconButton,
  Input,
  PanelButton,
  Pressable,
  RadioGroup,
  SearchField,
  Segmented,
  Select,
  Slider,
  Switch,
  Textarea,
  type Choice,
} from '.';
import { PanelAgents, Plus } from './icons';
import TipLayer from './TipLayer.svelte';

let mounted: Record<string, unknown>[] = [];
afterEach(async () => {
  for (const component of mounted) await unmount(component);
  mounted = [];
  document.body.innerHTML = '';
});

function show(component: unknown, props: Record<string, unknown>): HTMLElement {
  const target = document.createElement('div');
  document.body.append(target);
  mounted.push(mount(component as Component<Record<string, unknown>>, { target, props }));
  flushSync();
  return target;
}
/** What `bind:<name>` hands a component. */
const bind = (name: string, to: { value: unknown }): Record<string, unknown> =>
  Object.defineProperty({}, name, {
    get: () => to.value,
    set: (next) => {
      to.value = next;
    },
    enumerable: true,
  });
/** Props together, with their accessors: a spread would read them. */
const join = (...all: Record<string, unknown>[]): Record<string, unknown> =>
  all.reduce((out, props) => Object.defineProperties(out, Object.getOwnPropertyDescriptors(props)), {});
const words = (text: string) => createRawSnippet(() => ({ render: () => `<span>${text}</span>` }));
const one = (root: ParentNode, selector: string): HTMLElement => {
  const el = root.querySelector<HTMLElement>(selector);
  if (!el) throw new Error(`nothing matches ${selector}`);
  return el;
};
const all = (root: ParentNode, selector: string) => [...root.querySelectorAll<HTMLElement>(selector)];
const click = (el: HTMLElement) => {
  el.click();
  flushSync();
};
function key(el: HTMLElement, name: string, repeat = false): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key: name,
    code: name === ' ' ? 'Space' : name,
    bubbles: true,
    cancelable: true,
    repeat,
  });
  el.dispatchEvent(event);
  flushSync();
  return event;
}
const frame = async () => {
  await new Promise((done) => requestAnimationFrame(done));
  await tick();
  flushSync();
};
const CHOICES: readonly Choice[] = [
  { value: 'a', label: 'One' },
  { value: 'b', label: 'Two' },
  { value: 'c', label: 'Three', why: 'Sign in first' },
  { value: 'd', label: 'Four', disabled: true },
];
const states = (root: ParentNode, selector: string, name: string) =>
  all(root, selector).map((el) => el.getAttribute(name) === 'true');

describe('a button that cannot be used for a reason', () => {
  it('keeps its place and focus, says why, and does nothing', () => {
    const onclick = vi.fn();
    const onpointerdown = vi.fn();
    const onkeydown = vi.fn();
    const root = show(Pressable, {
      why: 'No remote',
      disabled: true,
      onclick,
      onpointerdown,
      onkeydown,
      children: words('Push'),
    });
    const button = one(root, 'button') as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.getAttribute('aria-description')).toBe('No remote');
    expect(button.dataset.tip).toBe('No remote');
    button.focus();
    expect(document.activeElement).toBe(button);
    click(button);
    button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(key(button, 'Enter').defaultPrevented).toBe(true);
    expect(key(button, ' ').defaultPrevented).toBe(true);
    expect([onclick, onpointerdown, onkeydown].map((f) => f.mock.calls.length)).toEqual([0, 0, 0]);
    // Keys that do not use it are its group's: arrows still move.
    key(button, 'ArrowRight');
    expect(onkeydown).toHaveBeenCalledTimes(1);
  });

  it('says its reason where it is when it is used: its tooltip at once, and once to a reader', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    try {
      show(TipLayer, {});
      const root = show(Pressable, { why: 'No remote', children: words('Push') });
      const button = one(root, 'button');
      const tooltip = () =>
        document.querySelector('[role="tooltip"][data-state="open"]')?.textContent.trim() ?? null;
      const said = () => document.querySelector('[role="status"][data-said]')?.textContent ?? null;
      // The press puts away what was open; the click says the reason.
      button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' }));
      flushSync();
      click(button);
      expect(tooltip()).toBe('No remote');
      expect(said()).toBe('');
      vi.advanceTimersByTime(100);
      expect(said()).toBe('No remote');
      vi.advanceTimersByTime(2400);
      flushSync();
      expect(tooltip()).toBeNull();
      // Its key says it again, to a reader too.
      key(button, 'Enter');
      expect(tooltip()).toBe('No remote');
      expect(said()).toBe('');
      vi.advanceTimersByTime(100);
      expect(said()).toBe('No remote');
      // Inside a modal dialog a reader hears only the dialog: the words are said there.
      const dialog = document.createElement('div');
      dialog.setAttribute('aria-modal', 'true');
      document.body.append(dialog);
      const props = { why: 'It needs a name', children: words('Create') };
      mounted.push(mount(Pressable as Component<Record<string, unknown>>, { target: dialog, props }));
      flushSync();
      click(one(dialog, 'button'));
      vi.advanceTimersByTime(100);
      expect(dialog.querySelector('[data-said]')?.textContent).toBe('It needs a name');
    } finally {
      vi.useRealTimers();
    }
  });

  it('that would open something does not open it with an arrow either', () => {
    const onkeydown = vi.fn();
    const root = show(Pressable, { why: 'Empty', 'aria-haspopup': 'menu', onkeydown, children: words('x') });
    expect(key(one(root, 'button'), 'ArrowDown').defaultPrevented).toBe(true);
    expect(onkeydown).not.toHaveBeenCalled();
  });

  it('does not submit its form, also while it is busy', () => {
    const form = document.createElement('form');
    const submitted = vi.fn((event: Event) => event.preventDefault());
    form.addEventListener('submit', submitted);
    document.body.append(form);
    for (const props of [{ why: 'Not yet' }, { busy: true }])
      mounted.push(
        mount(Button, { target: form, props: { ...props, type: 'submit', children: words('Go') } }),
      );
    mounted.push(mount(Button, { target: form, props: { type: 'submit', children: words('Go') } }));
    flushSync();
    for (const button of all(form, 'button')) click(button);
    expect(submitted).toHaveBeenCalledTimes(1);
  });

  it('is used again when the reason is gone', () => {
    const onclick = vi.fn();
    const props = $state<{ why: string | undefined; onclick: () => void; children: unknown }>({
      why: 'Wait',
      onclick,
      children: words('Go'),
    });
    const button = one(show(Button, props), 'button');
    click(button);
    expect(onclick).not.toHaveBeenCalled();
    props.why = undefined;
    flushSync();
    expect(button.hasAttribute('aria-disabled')).toBe(false);
    expect(button.hasAttribute('data-tip')).toBe(false);
    click(button);
    expect(onclick).toHaveBeenCalledTimes(1);
  });

  it('an empty reason is none', () => {
    const button = one(show(Button, { why: '', children: words('Go') }), 'button');
    expect(button.hasAttribute('aria-disabled')).toBe(false);
  });
});

describe('a key that is held down', () => {
  it('presses once, and not what its press moved the focus to', () => {
    const onkeydown = vi.fn();
    const button = one(show(Pressable, { onkeydown, children: words('Allow') }), 'button');
    expect(key(button, 'Enter').defaultPrevented).toBe(false);
    for (const name of ['Enter', ' ']) expect(key(button, name, true).defaultPrevented, name).toBe(true);
    expect(onkeydown).toHaveBeenCalledTimes(1);
    // Other keys repeat.
    expect(key(button, 'ArrowDown', true).defaultPrevented).toBe(false);
    expect(onkeydown).toHaveBeenCalledTimes(2);
  });

  it('moves a switch and a checkbox once', () => {
    for (const [component, role, name] of [
      [Switch, 'switch', ' '],
      [Switch, 'switch', 'Enter'],
      [Checkbox, 'checkbox', ' '],
    ] as const) {
      const on = $state({ value: false });
      const control = one(show(component, join({ label: 'x' }, bind('checked', on))), `[role="${role}"]`);
      key(control, name);
      for (let i = 0; i < 4; i++) key(control, name, true);
      expect(on.value, `${role}, ${name}`).toBe(true);
    }
  });

  it('asks a parent that refuses once', () => {
    for (const [component, selector, extra] of [
      [Segmented, '[role="radio"]', {}],
      [Chips, '[role="tab"]', { role: 'tabs' }],
    ] as const) {
      const onchange = vi.fn();
      const root = show(component, { label: 'x', items: CHOICES, value: 'a', onchange, ...extra });
      const second = all(root, selector)[1] as HTMLElement;
      key(second, ' ');
      for (let i = 0; i < 4; i++) key(second, ' ', true);
      expect(onchange, selector).toHaveBeenCalledTimes(1);
    }
  });
});

describe('buttons', () => {
  it('a running one has a spinner in place of its icon, and is not pressed again', () => {
    const onclick = vi.fn();
    const root = show(Button, { icon: Plus, busy: true, onclick, children: words('Add') });
    const button = one(root, 'button');
    expect(all(root, 'svg')).toHaveLength(0);
    expect(all(root, '.spinner')).toHaveLength(1);
    expect(button.getAttribute('aria-busy')).toBe('true');
    click(button);
    expect(onclick).not.toHaveBeenCalled();
  });

  it('one that waits for what it shows says so to a screen reader, without a spinner', () => {
    const root = show(Button, { 'aria-busy': 'true', disabled: true, children: words('Who commits') });
    const button = one(root, 'button');
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(all(root, '.spinner')).toHaveLength(0);
  });

  it('a running one without an icon keeps its words, which are its name, under the spinner', () => {
    const root = show(Button, { busy: true, children: words('Delete') });
    const button = one(root, 'button');
    expect(button.textContent.trim()).toBe('Delete');
    expect(one(button, '.opacity-0').textContent.trim()).toBe('Delete');
    expect(all(root, '.spinner')).toHaveLength(1);
  });

  it('a running one shows its words where it has a chevron or a mark to give up', () => {
    const chevron = show(Button, { busy: true, chevron: true, children: words('30 days') });
    expect(all(chevron, 'svg')).toHaveLength(0);
    const leading = show(Button, {
      busy: true,
      chevron: true,
      leading: words('W'),
      children: words('Claude Work'),
    });
    expect(all(leading, 'svg')).toHaveLength(1);
    expect(one(leading, '.opacity-0').textContent.trim()).toBe('W');
    for (const root of [chevron, leading]) expect(all(root, '.spinner')).toHaveLength(1);
  });

  it('the keys beside the words are not part of the name', () => {
    const root = show(Button, { hint: 'Ctrl Enter', children: words('Allow once') });
    const button = one(root, 'button');
    expect(button.getAttribute('aria-keyshortcuts')).toBe('Control+Enter');
    expect(one(button, '[aria-hidden="true"]').textContent).toBe('Ctrl Enter');
  });

  it('an icon button is named, and its tooltip has the keys or the reason', () => {
    const button = one(show(IconButton, { label: 'Search', icon: Plus, keys: ['Ctrl', 'K'] }), 'button');
    expect(button.getAttribute('aria-label')).toBe('Search');
    expect(button.dataset.tip).toBe('Search');
    expect(button.dataset.tipKeys).toBe('Ctrl\nK');
    expect(button.hasAttribute('aria-pressed')).toBe(false);
    const why = one(
      show(IconButton, { label: 'Push', icon: Plus, keys: ['Ctrl', 'P'], why: 'No remote' }),
      'button',
    );
    expect([why.getAttribute('aria-label'), why.dataset.tip, why.dataset.tipKeys]).toEqual([
      'Push',
      'No remote',
      undefined,
    ]);
    const none = one(show(IconButton, { label: 'Push', icon: Plus, tip: false, active: true }), 'button');
    expect(none.dataset.tip).toBeUndefined();
    expect(none.getAttribute('aria-pressed')).toBe('true');
  });

  it('a ghost button looks hovered while its menu is open, a steady one keeps its look', () => {
    const classes = (component: unknown, props: Record<string, unknown>) =>
      [...one(show(component, { 'aria-expanded': 'true', ...props }), 'button').classList].filter((c) =>
        c.startsWith('aria-expanded:'),
      );
    const label = { children: words('Work'), variant: 'ghost', size: 'strip' };
    expect(classes(Button, label)).toEqual(['aria-expanded:bg-hover', 'aria-expanded:text-fg']);
    expect(classes(Button, { ...label, steady: true })).toEqual([]);
    const icon = { label: 'More', icon: Plus };
    expect(classes(IconButton, icon)).toEqual(['aria-expanded:text-fg', 'aria-expanded:bg-hover']);
    // The bar's More is in the text colour while open (`active`), without a ground.
    expect(classes(IconButton, { ...icon, steady: true, active: true })).toEqual(['aria-expanded:text-fg']);
  });

  it('one in a box’s corner takes the box’s radius less its inset, and no other', () => {
    const radii = (component: unknown, props: Record<string, unknown>) =>
      [...one(show(component, props), 'button').classList].filter((c) => c.startsWith('rounded-'));
    const label = { children: words('Choose…'), variant: 'ghost', size: 'sm' };
    expect(radii(Button, label)).toEqual(['rounded-md']);
    expect(radii(Button, { ...label, corner: 'xs' })).toEqual(['rounded-xs']);
    const icon = { label: 'Clear', icon: Plus, size: 'xs' };
    expect(radii(IconButton, icon)).toEqual(['rounded-sm']);
    expect(radii(IconButton, { ...icon, corner: '2xs' })).toEqual(['rounded-2xs']);
    // In a field of 8, 4 px from its edge: 4. A search field's cross, 5 px in: 3.
    const rounded = (el: Element) => [...el.classList].filter((c) => c.startsWith('rounded-'));
    const folder = show(FolderField, { label: 'In', path: 'C:\\src', choose: 'Choose…', onchoose: () => {} });
    expect(rounded(one(folder, '[data-folder-choose]'))).toEqual(['rounded-xs']);
    const search = show(SearchField, { placeholder: 'Find', value: 'size' });
    expect(rounded(one(search, 'button[aria-label="Clear"]'))).toEqual(['rounded-2xs']);
  });

  it('a panel button says what its mark says', () => {
    const onclick = vi.fn();
    const root = show(PanelButton, {
      label: 'Agents',
      icon: PanelAgents,
      on: true,
      mark: 'working',
      onclick,
    });
    const button = one(root, 'button');
    expect(button.getAttribute('aria-label')).toBe('Agents, Working');
    expect(button.dataset.tip).toBe('Agents');
    expect(button.getAttribute('aria-pressed')).toBe('true');
    click(button);
    expect(onclick).toHaveBeenCalledTimes(1);
  });
});

describe('a switch', () => {
  it('moves what is bound to it', () => {
    const on = $state({ value: false });
    const root = show(Switch, join({ label: 'Tray' }, bind('checked', on)));
    const control = one(root, '[role="switch"]');
    expect([control.getAttribute('aria-label'), control.getAttribute('aria-checked')]).toEqual([
      'Tray',
      'false',
    ]);
    click(control);
    expect(on.value).toBe(true);
    expect(control.getAttribute('aria-checked')).toBe('true');
    key(control, ' ');
    expect(on.value).toBe(false);
    key(control, 'Enter');
    expect(on.value).toBe(true);
  });

  it('with a listener shows what the parent says: a refusal or a failed save never looks made', async () => {
    const props = $state({ label: 'Tray', checked: false, onchange: vi.fn<(on: boolean) => void>() });
    const control = one(show(Switch, props), '[role="switch"]');
    click(control);
    expect(props.onchange).toHaveBeenLastCalledWith(true, expect.anything());
    expect(control.getAttribute('aria-checked')).toBe('false');
    // A store that shows the change at once and takes it back.
    props.onchange = vi.fn<(on: boolean) => void>((on) => {
      props.checked = on;
    });
    flushSync();
    click(control);
    expect(control.getAttribute('aria-checked')).toBe('true');
    props.checked = false;
    flushSync();
    expect(control.getAttribute('aria-checked')).toBe('false');
  });

  it('hands its listener the click or the key that moved it', () => {
    const onchange = vi.fn<(on: boolean, event: { isTrusted: boolean }) => void>();
    const control = one(show(Switch, { label: 'Rust', checked: false, onchange }), '[role="switch"]');
    const press = new MouseEvent('click', { bubbles: true, cancelable: true });
    control.dispatchEvent(press);
    flushSync();
    expect(onchange).toHaveBeenLastCalledWith(true, press);
    for (const name of [' ', 'Enter']) {
      const event = key(control, name);
      expect(onchange, name).toHaveBeenLastCalledWith(true, event);
    }
    // A key that does not move it hands nothing on, and nothing is kept for a later move.
    key(control, 'Tab');
    expect(onchange).toHaveBeenCalledTimes(3);
  });

  it('is not moved while it is off, busy, or has a reason', () => {
    for (const extra of [{ disabled: true }, { busy: true }, { why: 'Set by your organization' }]) {
      const onchange = vi.fn();
      const control = one(show(Switch, { label: 'x', checked: true, onchange, ...extra }), '[role="switch"]');
      click(control);
      key(control, ' ');
      key(control, 'Enter');
      expect(onchange, JSON.stringify(extra)).not.toHaveBeenCalled();
    }
  });
});

describe('a checkbox', () => {
  it('is pressed by its words, with Space and not with Enter; a mixed one becomes on', () => {
    const checked = $state<{ value: boolean | 'mixed' }>({ value: 'mixed' });
    const root = show(Checkbox, join({ children: words('Amend') }, bind('checked', checked)));
    const control = one(root, '[role="checkbox"]');
    expect(control.textContent).toContain('Amend');
    expect(control.getAttribute('aria-checked')).toBe('mixed');
    click(one(control, 'span span'));
    expect(checked.value).toBe(true);
    key(control, ' ');
    expect(checked.value).toBe(false);
    key(control, 'Enter');
    expect(checked.value).toBe(false);
  });

  it('with a listener shows what the parent says, and is named where it has no words', () => {
    const onchange = vi.fn();
    const control = one(show(Checkbox, { checked: false, label: 'All', onchange }), '[role="checkbox"]');
    expect(control.getAttribute('aria-label')).toBe('All');
    click(control);
    expect(onchange).toHaveBeenCalledWith(true);
    expect(control.getAttribute('aria-checked')).toBe('false');
  });
});

describe.each([
  ['Segmented', Segmented, '[role="radio"]', 'aria-checked'],
  ['Chips', Chips, '[role="radio"]', 'aria-checked'],
  ['Chips as tabs', Chips, '[role="tab"]', 'aria-selected'],
  ['ChoiceTiles', ChoiceTiles, '[role="radio"]', 'aria-checked'],
  ['RadioGroup', RadioGroup, '[role="radio"]', 'aria-checked'],
] as const)('%s', (name, component, selector, state) => {
  const group = (extra: Record<string, unknown> = {}) =>
    show(
      component,
      join(
        { label: 'What', items: CHOICES },
        name === 'Chips as tabs' ? { role: 'tabs', controls: 'panel-1' } : {},
        extra,
      ),
    );

  it('has a name, one choice and one stop for Tab', () => {
    const root = group({ value: 'b' });
    expect(one(root, '[role="radiogroup"], [role="tablist"]').getAttribute('aria-label')).toBe('What');
    expect(states(root, selector, state)).toEqual([false, true, false, false]);
    expect(all(root, selector).map((el) => el.tabIndex)).toEqual([-1, 0, -1, -1]);
    if (name === 'Chips as tabs')
      expect(all(root, selector).every((el) => el.getAttribute('aria-controls') === 'panel-1')).toBe(true);
  });

  it('goes with the arrows, Home and End, past what is off, and chooses; a reason is reached only', () => {
    const value = $state({ value: 'a' });
    const root = group(bind('value', value));
    const items = all(root, selector);
    items[0]?.focus();
    flushSync();
    key(items[0] as HTMLElement, 'ArrowRight');
    expect(value.value).toBe('b');
    expect(document.activeElement).toBe(items[1]);
    key(items[1] as HTMLElement, 'ArrowRight');
    expect(document.activeElement).toBe(items[2]);
    expect(value.value).toBe('b');
    expect(items[2]?.dataset.tip).toBe('Sign in first');
    click(items[2] as HTMLElement);
    key(items[2] as HTMLElement, ' ');
    expect(value.value).toBe('b');
    // The fourth is off: the next after the third is the first.
    key(items[2] as HTMLElement, 'ArrowRight');
    expect(document.activeElement).toBe(items[0]);
    expect(value.value).toBe('a');
    key(items[0] as HTMLElement, 'End');
    expect(document.activeElement).toBe(items[2]);
    key(items[2] as HTMLElement, 'Home');
    expect(value.value).toBe('a');
    click(items[3] as HTMLElement);
    expect(value.value).toBe('a');
  });

  it('where nothing is chosen, or nothing it has, Tab stops at the first and the arrows choose', async () => {
    for (const none of [null, 'gone']) {
      const value = $state<{ value: string | null }>({ value: none });
      const root = group(bind('value', value));
      await tick();
      flushSync();
      const items = all(root, selector);
      expect(states(root, selector, state)).toEqual([false, false, false, false]);
      expect(items.map((el) => el.tabIndex)).toEqual([0, -1, -1, -1]);
      items[0]?.focus();
      flushSync();
      // The focus alone chooses nothing.
      expect(value.value).toBe(none);
      key(items[0] as HTMLElement, 'ArrowRight');
      expect(value.value).toBe('b');
      value.value = none;
      flushSync();
      items[0]?.focus();
      key(items[0] as HTMLElement, 'End');
      // The last that is reached has a reason.
      expect(document.activeElement).toBe(items[2]);
      expect(value.value).toBe(none);
    }
  });

  it('takes an empty value for one like any other', () => {
    const value = $state({ value: 'a' });
    const items: readonly Choice[] = [
      { value: '', label: 'As the app' },
      { value: 'a', label: 'One' },
    ];
    const root = group(join({ items }, bind('value', value)));
    const [first, second] = all(root, selector) as [HTMLElement, HTMLElement];
    second.focus();
    key(second, 'ArrowLeft');
    expect(value.value).toBe('');
    expect(states(root, selector, state)).toEqual([true, false]);
    key(first, 'ArrowRight');
    expect(value.value).toBe('a');
  });

  it('with a listener shows what the parent says, and asks it once', () => {
    const onchange = vi.fn();
    const root = group({ value: 'a', onchange });
    const second = all(root, selector)[1] as HTMLElement;
    // What the mouse does: the focus, then the click.
    second.focus();
    flushSync();
    expect(onchange).not.toHaveBeenCalled();
    click(second);
    expect(onchange.mock.calls).toEqual([['b']]);
    expect(states(root, selector, state)).toEqual([true, false, false, false]);
  });

  it('does not choose because the focus comes back', () => {
    const value = $state({ value: 'a' });
    const root = group(bind('value', value));
    const [first] = all(root, selector) as [HTMLElement];
    first.focus();
    click(first);
    // It becomes another by other means, and the window takes the focus back to the first.
    value.value = 'b';
    flushSync();
    first.blur();
    first.focus();
    flushSync();
    expect(value.value).toBe('b');
  });
});

describe('a select', () => {
  async function open(props: Record<string, unknown>): Promise<{ button: HTMLElement; menu: HTMLElement }> {
    const root = show(Select, join({ label: 'Keep for', items: CHOICES }, props));
    const button = one(root, 'button');
    button.focus();
    key(button, 'Enter');
    await frame();
    return { button, menu: one(document, '[role="menu"]') };
  }
  const closed = async () => {
    await tick();
    flushSync();
    return all(document, '[role="menu"][data-state="open"]').length === 0;
  };

  it('says what it is and what is chosen', () => {
    const button = one(show(Select, { label: 'Keep for', items: CHOICES, value: 'b' }), 'button');
    expect(button.getAttribute('aria-label')).toBe('Keep for: Two');
    expect(button.textContent.trim()).toBe('Two');
    expect(button.getAttribute('aria-haspopup')).toBe('menu');
    const empty = one(show(Select, { label: 'Profile', items: CHOICES, placeholder: 'Choose' }), 'button');
    // What it shows is in its name, the placeholder too.
    expect([empty.getAttribute('aria-label'), empty.textContent.trim()]).toEqual([
      'Profile: Choose',
      'Choose',
    ]);
    const bare = one(show(Select, { label: 'Profile', items: CHOICES }), 'button');
    expect(bare.getAttribute('aria-label')).toBe('Profile');
    expect(one(empty, 'span').classList.contains('text-faint')).toBe(true);
    // A chosen one that is gone is a problem: in the attention tone, and named.
    const gone = one(
      show(Select, { label: 'Shell', items: CHOICES, placeholder: 'Not found', tone: 'attention' }),
      'button',
    );
    expect([gone.getAttribute('aria-label'), gone.textContent.trim()]).toEqual([
      'Shell: Not found',
      'Not found',
    ]);
    expect([...one(gone, 'span').classList].filter((c) => c.startsWith('text-'))).toContain('text-attention');
    expect(one(gone, 'span').classList.contains('text-faint')).toBe(false);
  });

  it('has the edge of a field, and writes its choice in 400', () => {
    // It stands among fields: an outline button's 1.7:1 edge would not match theirs.
    const button = one(show(Select, { label: 'Keep for', items: CHOICES, value: 'b' }), 'button');
    expect(button.classList).toContain('border-edge');
    expect(button.classList).toContain('font-normal');
    for (const lost of ['border-line-strong', 'font-medium']) expect(button.classList).not.toContain(lost);
  });

  it('draws a choice’s mark at the size of its place', async () => {
    // An account's avatar: 18 on the button and in a row of one line, 24 in a row of two.
    const mark = createRawSnippet((value: () => string, size: () => number) => ({
      render: () => `<i data-mark="${value()}" data-size="${size()}"></i>`,
    }));
    const items = [
      { value: 'p', label: 'Claude Personal', detail: 'Claude Max' },
      { value: 't', label: 'Team Shared' },
    ];
    const { button, menu } = await open({ items, value: 'p', mark });
    const sizes = (root: ParentNode) =>
      all(root, '[data-mark]').map((i) => `${i.dataset.mark} ${i.dataset.size}`);
    expect(sizes(button)).toEqual(['p 18']);
    expect(sizes(menu)).toEqual(['p 24', 't 18']);
  });

  it('opens on its choice, and a pick chooses', async () => {
    const value = $state<{ value: string | null }>({ value: 'b' });
    const { menu } = await open(bind('value', value));
    const rows = all(menu, '[role="menuitemradio"]');
    expect(rows.map((row) => row.textContent.trim())).toEqual(['One', 'Two', 'Three', 'Four']);
    expect(document.activeElement).toBe(rows[1]);
    expect(states(menu, '[role="menuitemradio"]', 'aria-checked')).toEqual([false, true, false, false]);
    expect(menu.dataset.overlay).toBe('menu');
    expect(menu.hasAttribute('data-own-esc')).toBe(true);
    click(rows[0] as HTMLElement);
    expect(value.value).toBe('a');
    expect(await closed()).toBe(true);
  });

  it('opened with the mouse it takes the focus after the press, which would take it back', async () => {
    const button = one(show(Select, { label: 'x', items: CHOICES, value: 'b' }), 'button');
    button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, cancelable: true }));
    await tick();
    flushSync();
    // What the browser does next.
    button.focus();
    await frame();
    expect(document.activeElement).toBe(all(document, '[role="menuitemradio"]')[1]);
  });

  it('does not press a row with the key that opened it, while it is held', async () => {
    const onchange = vi.fn();
    const { menu } = await open({ value: 'a', onchange });
    const row = all(menu, '[role="menuitemradio"]')[1] as HTMLElement;
    row.focus();
    for (const name of ['Enter', ' ']) expect(key(row, name, true).defaultPrevented).toBe(true);
    expect(onchange).not.toHaveBeenCalled();
    expect(await closed()).toBe(false);
  });

  it('gives the focus back to its button when a press outside leaves it nowhere', async () => {
    const { button, menu } = await open({ value: 'a' });
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
    await closed();
    (document.activeElement as HTMLElement | null)?.blur();
    key(menu, 'Escape');
    await frame();
    await frame();
    expect(document.activeElement).toBe(button);
  });

  it('says that there is nothing to choose, and shows no group without rows', async () => {
    const { menu } = await open({ items: [] });
    const row = one(menu, '[role="menuitem"]');
    expect([row.textContent.trim(), row.getAttribute('aria-disabled')]).toEqual([
      'Nothing to choose',
      'true',
    ]);
    expect(document.activeElement).toBe(row);
    click(row);
    expect(await closed()).toBe(false);
    document.body.innerHTML = '';
    const other = await open({
      items: undefined,
      groups: [
        { label: 'Yours', items: [] },
        { label: 'This computer', items: CHOICES.slice(0, 1) },
      ],
    });
    expect(other.menu.textContent).not.toContain('Yours');
    expect(other.menu.textContent).toContain('This computer');
    document.body.innerHTML = '';
    const own = await open({ items: [], empty: 'No profile yet' });
    expect(one(own.menu, '[role="menuitem"]').textContent.trim()).toBe('No profile yet');
  });

  it('keeps the id and the listeners it is given', async () => {
    const heard: string[] = [];
    const root = show(Select, {
      label: 'x',
      items: CHOICES,
      value: 'a',
      id: 'the-select',
      onkeydown: () => heard.push('key'),
      onclick: () => heard.push('click'),
      'data-measure': 'select',
    });
    const button = one(root, '#the-select');
    expect(button.dataset.measure).toBe('select');
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    key(button, 'Enter');
    await frame();
    expect(heard).toEqual(['click', 'key']);
    expect(all(document, '[role="menu"]')).toHaveLength(1);
  });

  it('a row with a reason is reached, says it and is not picked', async () => {
    const onchange = vi.fn();
    const { menu } = await open({ value: 'a', onchange });
    const row = all(menu, '[role="menuitemradio"]')[2] as HTMLElement;
    expect([row.dataset.tip, row.getAttribute('aria-disabled')]).toEqual(['Sign in first', 'true']);
    row.focus();
    click(row);
    expect(onchange).not.toHaveBeenCalled();
    expect(await closed()).toBe(false);
  });

  it('with a listener shows what the parent says; the same choice again is none', async () => {
    const onchange = vi.fn();
    const { button, menu } = await open({ value: 'a', onchange });
    click(all(menu, '[role="menuitemradio"]')[0] as HTMLElement);
    expect(onchange).not.toHaveBeenCalled();
    click(all(menu, '[role="menuitemradio"]')[1] as HTMLElement);
    expect(onchange).toHaveBeenCalledWith('b');
    expect(button.textContent.trim()).toBe('One');
  });

  it('has groups, and a last row that adds', async () => {
    const onselect = vi.fn();
    const { menu } = await open({
      items: undefined,
      groups: [
        { label: 'Yours', items: CHOICES.slice(0, 1) },
        { label: 'This computer', items: CHOICES.slice(1, 2) },
      ],
      value: 'b',
      add: { label: 'Add a profile', onselect },
    });
    expect(menu.textContent.replace(/\s+/g, ' ')).toContain('Yours');
    expect(all(menu, '[role="menuitemradio"]')).toHaveLength(2);
    const add = one(menu, '[role="menuitem"]');
    expect(add.textContent.trim()).toBe('Add a profile');
    click(add);
    expect(onselect).toHaveBeenCalledTimes(1);
    expect(await closed()).toBe(true);
  });

  it('typing finds a row, also by its second word; a space alone presses', async () => {
    const onchange = vi.fn();
    const { menu } = await open({
      items: [
        { value: 'p', label: 'Claude Personal' },
        { value: 'w', label: 'Claude Work' },
        { value: 'x', label: 'Team Shared' },
      ],
      value: 'x',
      onchange,
    });
    for (const letter of 'claude w') key(document.activeElement as HTMLElement, letter);
    expect(document.activeElement?.textContent.trim()).toBe('Claude Work');
    expect(onchange).not.toHaveBeenCalled();
    expect(menu.isConnected).toBe(true);
  });

  it('does not open while it is off, busy, or has a reason', async () => {
    for (const extra of [{ disabled: true }, { busy: true }, { why: 'Set by your organization' }]) {
      const button = one(show(Select, { label: 'x', items: CHOICES, value: 'a', ...extra }), 'button');
      key(button, 'Enter');
      key(button, 'ArrowDown');
      button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
      click(button);
      await tick();
      flushSync();
      expect(all(document, '[role="menu"]'), JSON.stringify(extra)).toHaveLength(0);
    }
  });
});

describe('fields', () => {
  it('a field names its control, and says what is wrong', () => {
    const got: Record<string, unknown>[] = [];
    const root = show(Field, {
      label: 'E-mail',
      hint: 'Where hosts know you',
      error: 'That is not an address',
      children: createRawSnippet((args: () => Record<string, unknown>) => {
        got.push(args());
        return { render: () => '<i></i>' };
      }),
    });
    const { id, describedby, invalid } = got[0] as { id: string; describedby: string; invalid: boolean };
    expect(one(root, 'label').getAttribute('for')).toBe(id);
    expect(invalid).toBe(true);
    const said = describedby.split(' ').map((part) => document.getElementById(part)?.textContent);
    expect(said).toEqual(['That is not an address', 'Where hosts know you']);
    expect(one(root, '[role="alert"]').textContent).toBe('That is not an address');
  });

  it('a field names a select, too', () => {
    const root = show(Field, {
      label: 'Host',
      children: createRawSnippet((args: () => { id: string }) => ({
        render: () => '<div></div>',
        setup: (el) => {
          mounted.push(
            mount(Select as unknown as Component<Record<string, unknown>>, {
              target: el,
              props: { id: args().id, label: 'Host', items: CHOICES, value: 'a' },
            }),
          );
        },
      })),
    });
    const button = one(root, 'button');
    expect(button.id).not.toBe('');
    expect(one(root, 'label').getAttribute('for')).toBe(button.id);
  });

  it('an input is bound, does not correct, and takes a press beside its text', () => {
    const value = $state({ value: 'gitlab.com' });
    const root = show(Input, join({ 'aria-label': 'Address', leading: words('icon') }, bind('value', value)));
    const input = one(root, 'input') as HTMLInputElement;
    expect([input.value, input.getAttribute('autocomplete'), input.getAttribute('spellcheck')]).toEqual([
      'gitlab.com',
      'off',
      'false',
    ]);
    input.value = 'x';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    flushSync();
    expect(value.value).toBe('x');
    const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    one(root, 'span').dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(input);
    const inside = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    input.dispatchEvent(inside);
    expect(inside.defaultPrevented).toBe(false);
  });

  it('a search field is cleared by its button, which stands there only then', () => {
    const value = $state({ value: '' });
    const onclear = vi.fn();
    const root = show(SearchField, join({ placeholder: 'Filter', onclear }, bind('value', value)));
    const input = one(root, 'input') as HTMLInputElement;
    expect([input.getAttribute('role'), input.getAttribute('aria-label')]).toEqual(['searchbox', 'Filter']);
    expect(all(root, 'button')).toHaveLength(0);
    value.value = 'resize';
    flushSync();
    const clear = one(root, 'button');
    expect(clear.getAttribute('aria-label')).toBe('Clear');
    click(clear);
    expect(value.value).toBe('');
    expect(onclear).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(input);
    expect(all(root, 'button')).toHaveLength(0);
  });

  it("a search field on a popup's frost or with no box says its placeholder in the secondary tone", () => {
    const tone = (size: string) =>
      [...one(show(SearchField, { placeholder: 'Find', size }), 'input').classList].filter((c) =>
        c.startsWith('placeholder:'),
      );
    expect(tone('pop')).toEqual(['placeholder:text-muted']);
    expect(tone('line')).toEqual(['placeholder:text-muted']);
    expect(tone('bar')).toEqual(['placeholder:text-muted']);
    expect(tone('md')).toEqual(['placeholder:text-faint']);
  });

  it('a search field that is off or only to read cannot be cleared', () => {
    for (const extra of [{ disabled: true }, { readonly: true }]) {
      const root = show(SearchField, { placeholder: 'Filter', value: 'resize', ...extra });
      expect(all(root, 'button'), JSON.stringify(extra)).toHaveLength(0);
    }
  });

  it('a field toggle says whether it is on', () => {
    const pressed = $state({ value: false });
    const onclick = vi.fn();
    const root = show(
      FieldToggle,
      join({ label: 'Match case', text: 'Aa', onclick }, bind('pressed', pressed)),
    );
    const button = one(root, 'button');
    expect([button.getAttribute('aria-label'), button.dataset.sign]).toEqual(['Match case', 'Aa']);
    // The sign is drawn: it is no text of the name's.
    expect(button.textContent.trim()).toBe('');
    click(button);
    expect(pressed.value).toBe(true);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(onclick).toHaveBeenCalledTimes(1);
    // On, it still answers the pointer: a veil under it, a deeper one pressed, over its ground.
    flushSync();
    for (const cls of ['bg-selected', 'over:veil-hover', 'down:veil-pressed'])
      expect(button.classList).toContain(cls);
  });

  it('a text area keeps its heights', () => {
    const plain = one(show(Textarea, { 'aria-label': 'Reason' }), 'textarea');
    expect(plain.style.minHeight).toBe('84px');
    const rows = one(show(Textarea, { rows: 3, maxHeight: 200 }), 'textarea');
    expect(rows.style.minHeight).toContain('3lh');
    expect(rows.style.maxHeight).toBe('200px');
    const lines = one(show(Textarea, { rows: 5, maxRows: 10 }), 'textarea');
    expect(lines.style.maxHeight).toContain('10lh');
    const bare = one(show(Textarea, { bare: true }), 'textarea');
    expect(bare.style.minHeight).toBe('');
  });

  it('a slider counts in words', () => {
    const onchange = vi.fn();
    const root = show(Slider, {
      label: 'Zoom',
      min: 0,
      max: 200,
      value: 100,
      onchange,
      format: (n: number) => `${n} %`,
    });
    const input = one(root, 'input') as HTMLInputElement;
    expect([input.getAttribute('aria-label'), input.getAttribute('aria-valuetext')]).toEqual([
      'Zoom',
      '100 %',
    ]);
    input.value = '150';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(onchange).toHaveBeenCalledWith(150);
  });

  it('a slider stands where its value is, also after a change its parent does not take', async () => {
    const props = $state({
      label: 'Zoom',
      min: 0,
      max: 100,
      value: 30,
      onchange: vi.fn<(value: number) => void>(),
      oninput: vi.fn(),
    });
    const input = one(show(Slider, props), 'input') as HTMLInputElement;
    const move = async (to: string) => {
      input.value = to;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
      flushSync();
    };
    for (const to of ['40', '41']) {
      await move(to);
      expect(props.onchange).toHaveBeenLastCalledWith(Number(to));
      expect(input.value).toBe('30');
    }
    expect(props.oninput).toHaveBeenCalledTimes(2);
    props.onchange = vi.fn<(value: number) => void>((value) => {
      props.value = value;
    });
    flushSync();
    await move('50');
    expect(input.value).toBe('50');
  });

  it('a file pick hands over what was picked, the same file again too', () => {
    const onpick = vi.fn();
    let open: () => void = () => undefined;
    const root = show(FilePick, {
      accept: '.png',
      multiple: true,
      onpick,
      children: createRawSnippet((args: () => { open: () => void }) => {
        open = args().open;
        return { render: () => '<b></b>' };
      }),
    });
    const input = one(root, 'input') as HTMLInputElement;
    const asked = vi.spyOn(input, 'click').mockImplementation(() => undefined);
    open();
    expect(asked).toHaveBeenCalledTimes(1);
    const files = [new File(['x'], 'a.png')];
    Object.defineProperty(input, 'files', { value: files, configurable: true });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    expect(onpick).toHaveBeenCalledWith(files);
    expect(input.value).toBe('');
    // Nothing picked, nothing said.
    Object.defineProperty(input, 'files', { value: [], configurable: true });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    expect(onpick).toHaveBeenCalledTimes(1);
  });
});

describe('cut text', () => {
  it('has its whole as the tooltip, only while it is cut', () => {
    const el = document.createElement('span');
    el.textContent = ' A long name ';
    const size = { scrollWidth: 200, clientWidth: 100, scrollHeight: 20, clientHeight: 20 };
    for (const name of Object.keys(size) as (keyof typeof size)[])
      Object.defineProperty(el, name, { get: () => size[name], configurable: true });
    document.body.append(el);
    const action = fullText(el, undefined);
    const enter = () => el.dispatchEvent(new PointerEvent('pointerenter'));
    enter();
    expect(el.title).toBe('A long name');
    size.scrollWidth = 100;
    enter();
    expect(el.hasAttribute('title')).toBe(false);
    size.scrollWidth = 200;
    if (action && 'update' in action) action.update?.('The whole');
    enter();
    expect(el.title).toBe('The whole');
    // A tooltip of the page's says more: it is the only one.
    el.dataset.tip = 'C:\\src\\a long name';
    enter();
    expect(el.hasAttribute('title')).toBe(false);
    // So does one of the element it stands in (a pill's name).
    delete el.dataset.tip;
    const pill = document.createElement('span');
    pill.dataset.tip = 'main\nIn sync with origin/main';
    pill.append(el);
    document.body.append(pill);
    enter();
    expect(el.hasAttribute('title')).toBe(false);
    if (action && 'destroy' in action) action.destroy?.();
  });
});
