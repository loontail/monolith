// The row under the composer's field: the model plate opens one menu, the models (each its name over
// its description) and under them the effort switch, whose levels a model does not
// have stay in it, faded, and say why; a model picked there leaves the menu open with that model's
// levels, and the switch waits while a pick is on its way; Left and Right move along the switch, Up
// leaves it, Up and Down come into it on the current level, the pointer and End where they point,
// and the level under either is lit; each level's tooltip says what it does, no line under the
// switch repeats it. Under the effort,
// Ultracode's switch leaves the level as it is and the plate names it while it is on; picked on where
// it cannot be on, it says so and a click takes the pick back. The earlier versions of a model stand
// behind "More models", open at once where one of them is picked. Every plate's list (where New chat
// starts, the model, the permission mode) hangs from its plate the same way, not from the composer:
// over the plate, its left at the plate's.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { $ as one, all, cleanup, click, focused, press, settle, show } from '@monolith/design-system/dom';
import { i18n } from '$lib/i18n/index.svelte';
import type { Effort, ModelInfo } from '$lib/runtime/types';
import ModelMenu from './ModelMenu.svelte';
import PermissionMenu from './PermissionMenu.svelte';
import StartMenu from './StartMenu.svelte';

const t = i18n.t;

const row = (value: string, displayName: string, levels: ModelInfo['supportedEffortLevels']): ModelInfo => ({
  value,
  resolvedModel: `claude-${value}`,
  displayName,
  description: null,
  supportsEffort: true,
  supportedEffortLevels: levels,
  supportsAdaptiveThinking: true,
  supportsFastMode: false,
  supportsAutoMode: true,
});
const OPUS = {
  ...row('opus', 'Opus 5.5', ['low', 'medium', 'high', 'xhigh', 'max']),
  description: 'Most capable for complex work',
};
const HAIKU = row('haiku', 'Haiku 5.5', ['low', 'medium', 'high']);

function mount(over: Record<string, unknown> = {}) {
  const calls = {
    model: vi.fn<(model: string | null) => boolean | undefined>(),
    effort: vi.fn(),
    ultracode: vi.fn<(on: boolean) => void>(),
  };
  // The parent's pick: the plate and the switch follow it.
  const props = $state({
    catalog: [OPUS, HAIKU],
    model: 'opus',
    effort: 'medium' as Effort | null,
    ultracode: false,
    waiting: false,
    ultracodePending: false,
    onpick: (model: string | null) => {
      const asks = calls.model(model);
      if (asks !== true) props.model = model ?? 'opus';
      return asks;
    },
    onpickEffort: calls.effort,
    onpickUltracode: calls.ultracode,
    onretry: () => {},
    ...over,
  });
  show(ModelMenu, props);
  return { calls, props };
}

const mouse = (type: string, el: HTMLElement) =>
  el.dispatchEvent(new PointerEvent(type, { bubbles: type === 'pointermove', pointerType: 'mouse' }));
/** The pointer goes from one level onto the next, as it does across the switch. */
async function hover(name: string): Promise<void> {
  const at = document.activeElement;
  if (at instanceof HTMLElement && at.matches('[data-menu-segments] *')) mouse('pointerleave', at);
  await settle();
  mouse('pointermove', segment(name));
  mouse('pointerenter', segment(name));
  await settle();
}
const modelRow = (name: string) => {
  const el = all('[role="menuitemradio"]').find((r) => r.textContent?.includes(name));
  if (!el) throw new Error(`no row ${name}`);
  return el;
};

const segments = () => all('[data-menu-segments] [role="menuitemradio"]');
const segment = (name: string) => {
  const el = segments().find((s) => s.textContent?.trim() === name);
  if (!el) throw new Error(`no level ${name}`);
  return el;
};
/** What a level says of itself: its tooltip. */
const hint = (name?: string) =>
  (name === undefined ? (document.activeElement as HTMLElement) : segment(name)).getAttribute('data-tip');
const ultracodeRow = () => one('[role="menuitemcheckbox"]');
const switchMark = () => ultracodeRow().querySelector('[data-switch-mark]')?.getAttribute('data-switch-mark');
/** The plate's words; its dots stand apart by the plate's gap. */
const plateWords = () =>
  one('[data-chip="model"]')
    .textContent?.replace(/\s*·\s*/gu, ' · ')
    .replace(/\s+/gu, ' ')
    .trim();
/** The current level under the keys: the tint of a lit row over its own ground. */
const KEYED_CURRENT = '[&[aria-checked=true][data-highlighted]:focus-visible]:veil-hover';

afterEach(cleanup);

describe('the model plate', () => {
  it('opened without a catalog, asks for one, once per open, and not while it loads or failed', async () => {
    const load = vi.fn();
    const { props } = mount({ catalog: [], model: null, onload: load });
    await click('[data-chip="model"]');
    expect(load).toHaveBeenCalledTimes(1);
    await press('Escape');
    // With a catalog nothing is asked.
    props.catalog = [OPUS, HAIKU];
    await settle();
    await click('[data-chip="model"]');
    expect(load).toHaveBeenCalledTimes(1);
    await press('Escape');
    await cleanup();
    const quiet = vi.fn();
    mount({ catalog: [], model: null, loading: true, onload: quiet });
    await click('[data-chip="model"]');
    expect(quiet).not.toHaveBeenCalled();
  });

  it('says the model and its level, and opens the models with the effort under them', async () => {
    mount();
    expect(one('[data-chip="model"]').getAttribute('aria-label')).toBe('Model: Opus 5.5 · Medium');
    await click('[data-chip="model"]');
    // A model is a row of two lines: its name, and under it what it is for, no tooltip saying it again.
    const lines = modelRow('Opus 5.5').querySelector('.grid')?.children ?? [];
    expect([...lines].map((line) => line.textContent?.trim())).toEqual([
      'Opus 5.5',
      'Most capable for complex work',
    ]);
    expect(modelRow('Opus 5.5').getAttribute('data-tip')).toBeNull();
    // A model the catalog says nothing of is its name alone.
    expect(modelRow('Haiku 5.5').querySelector('.grid')?.children.length).toBe(1);
    // The effort's label says no more than its name.
    expect(document.body.textContent).not.toContain('how long it thinks');
    expect(segments().map((s) => s.textContent?.trim())).toEqual([
      'Default',
      'Low',
      'Medium',
      'High',
      'Extra high',
      'Max',
    ]);
    expect(segment('Medium').getAttribute('aria-checked')).toBe('true');
    // Each level says what it does in its tooltip; no line under the switch.
    expect(hint('Medium')).toBe(t('effort.hintLine', { level: 'Medium', hint: t('effort.medium.hint') }));
    expect(hint('High')).toBe(t('effort.hintLine', { level: 'High', hint: t('effort.high.hint') }));
    expect(segment('High').getAttribute('aria-description')).toBe(hint('High'));
    expect(all('[data-segments-hint]')).toEqual([]);
  });

  it('picks a level, and Default as none', async () => {
    const { calls } = mount();
    await click('[data-chip="model"]');
    await click(segment('High'));
    expect(calls.effort).toHaveBeenCalledWith('high');
    expect(all('[role="menu"]')).toEqual([]);
    await click('[data-chip="model"]');
    await click(segment('Default'));
    expect(calls.effort).toHaveBeenLastCalledWith(null);
    expect(calls.model).not.toHaveBeenCalled();
  });

  it('keeps the levels a model does not have, faded, with the reason, and picks none of them', async () => {
    const { calls } = mount({ model: 'haiku', effort: 'high' });
    await click('[data-chip="model"]');
    const why = t('effort.notFor', { model: 'Haiku 5.5' });
    for (const name of ['Extra high', 'Max']) {
      expect(segment(name).getAttribute('aria-disabled')).toBe('true');
      expect(segment(name).getAttribute('aria-description')).toBe(why);
    }
    await click(segment('Max'));
    expect(calls.effort).not.toHaveBeenCalled();
    expect(all('[role="menu"]')).not.toEqual([]);
    // Its model row says how far it goes.
    expect(document.body.textContent).toContain(t('model.effortUpTo', { level: 'High' }));
  });

  it('comes into the switch on the current level; Left and Right move, Up leaves it', async () => {
    mount();
    one('[data-chip="model"]').focus();
    await press('Enter');
    expect(focused()).toContain('Opus 5.5');
    // At rest the current level has its own ground; the keys at it tint that ground (no ring).
    expect(segment('Medium').hasAttribute('data-highlighted')).toBe(false);
    expect(segment('Medium').className).toContain(KEYED_CURRENT);
    // Down past the last model: the current level, not the first one.
    await press('ArrowDown');
    await press('ArrowDown');
    expect(focused()).toBe('Medium');
    expect(segment('Medium').getAttribute('aria-checked')).toBe('true');
    expect(segment('Medium').hasAttribute('data-highlighted')).toBe(true);
    await press('ArrowRight');
    expect(focused()).toBe('High');
    expect(hint()).toBe(t('effort.hintLine', { level: 'High', hint: t('effort.high.hint') }));
    expect(hint('Extra high')).toBe(
      t('effort.hintLine', { level: 'Extra high', hint: t('effort.xhigh.hint') }),
    );
    await press('ArrowLeft');
    await press('ArrowLeft');
    expect(focused()).toBe('Low');
    await press('ArrowUp');
    expect(focused()).toContain('Haiku 5.5');
  });

  it('lights the level under the pointer or the keys, and leaves the pointer and End where they go', async () => {
    const { calls } = mount();
    await click('[data-chip="model"]');
    // Across the switch the focus follows the pointer, not back to the current level.
    for (const name of ['High', 'Extra high', 'Max']) {
      await hover(name);
      expect(focused()).toBe(name);
      expect(segment(name).hasAttribute('data-highlighted')).toBe(true);
    }
    expect(hint()).toBe(t('effort.hintLine', { level: 'Max', hint: t('effort.max.hint') }));
    // Lit by its ground, as a row of a menu is: no ring.
    const look = segment('Max').className;
    expect(look).toContain('focus-visible:outline-none');
    expect(look).toContain(
      '[&[data-highlighted]:not([aria-checked=true]):is(:hover,:focus-visible)]:bg-hover',
    );
    await press('Enter');
    expect(calls.effort).toHaveBeenCalledWith('max');
    await cleanup();

    mount({ onpickUltracode: undefined });
    one('[data-chip="model"]').focus();
    await press('Enter');
    await press('End');
    expect(focused()).toBe('Max');
    await press('ArrowLeft');
    expect(focused()).toBe('Extra high');
    expect(segment('Extra high').hasAttribute('data-highlighted')).toBe(true);
  });

  it('stays open on a model pick, with the levels of that model, and waits while a pick goes', async () => {
    const { calls, props } = mount();
    await click('[data-chip="model"]');
    await click(modelRow('Haiku 5.5'));
    expect(calls.model).toHaveBeenCalledWith('haiku');
    expect(all('[role="menu"]')).not.toEqual([]);
    for (const name of ['Extra high', 'Max'])
      expect(segment(name).getAttribute('aria-disabled')).toBe('true');
    expect(segment('High').getAttribute('aria-disabled')).not.toBe('true');
    // Until the CLI answered, no level and no other model is taken, and the rows say so.
    props.waiting = true;
    await settle();
    expect(hint('High')).toBe(t('composer.why.wait'));
    expect(segment('High').getAttribute('aria-description')).toBe(t('composer.why.wait'));
    await click(segment('High'));
    expect(calls.effort).not.toHaveBeenCalled();
    const opus = modelRow('Opus 5.5');
    expect(opus.getAttribute('aria-disabled')).toBe('true');
    expect(opus.getAttribute('aria-description')).toBe(t('composer.why.wait'));
    expect(modelRow('Haiku 5.5').hasAttribute('data-why')).toBe(false);
    await click(opus);
    expect(calls.model).toHaveBeenCalledTimes(1);
    expect(modelRow('Haiku 5.5').getAttribute('aria-checked')).toBe('true');
    expect(all('[role="menu"]')).not.toEqual([]);
    props.waiting = false;
    await settle();
    expect(modelRow('Opus 5.5').hasAttribute('data-why')).toBe(false);
    await click(segment('High'));
    expect(calls.effort).toHaveBeenCalledWith('high');
  });

  it('a pick that closes the menu leaves the focus on the plate, which waits for the answer', async () => {
    const plain: ModelInfo = { ...row('plain', 'Plain 5', []), supportsEffort: false };
    const { calls, props } = mount({ catalog: [OPUS, plain] });
    // The chat's pick goes: the plate waits until the CLI answered.
    calls.model.mockImplementation(() => void (props.waiting = true));
    const plate = one('[data-chip="model"]');
    plate.focus();
    await press('Enter');
    expect(focused()).toContain('Opus 5.5');
    await press('ArrowDown');
    await press('Enter');
    expect(calls.model).toHaveBeenCalledWith('plain');
    expect(all('[role="menu"]')).toEqual([]);
    expect(document.activeElement).toBe(plate);
    expect(plate.hasAttribute('disabled')).toBe(false);
    expect(plate.getAttribute('aria-description')).toBe(t('composer.why.wait'));
    await press('Enter');
    expect(all('[role="menu"]')).toEqual([]);
    props.waiting = false;
    await settle();
    expect(document.activeElement).toBe(plate);
    await press('Enter');
    expect(all('[role="menu"]')).not.toEqual([]);
  });

  it('gives the focus back to the waiting plate when Esc closes the menu a pick left open', async () => {
    const { calls, props } = mount();
    calls.model.mockImplementation(() => void (props.waiting = true));
    const plate = one('[data-chip="model"]');
    plate.focus();
    await press('Enter');
    await press('ArrowDown');
    await press('Enter');
    expect(calls.model).toHaveBeenCalledWith('haiku');
    // The model has levels: the menu stays open while its pick goes.
    expect(all('[role="menu"]')).not.toEqual([]);
    await press('Escape');
    expect(all('[role="menu"]')).toEqual([]);
    expect(document.activeElement).toBe(plate);
    expect(plate.getAttribute('aria-description')).toBe(t('composer.why.wait'));
  });

  it('closes on a model pick that asks first, and on one where it has no effort', async () => {
    const { calls } = mount();
    calls.model.mockReturnValue(true);
    await click('[data-chip="model"]');
    await click(modelRow('Haiku 5.5'));
    expect(calls.model).toHaveBeenCalledWith('haiku');
    expect(all('[role="menu"]')).toEqual([]);
    await cleanup();

    // A model without levels: the switch would go from under the pointer.
    for (const [name, old] of [
      ['Old 1', row('old', 'Old 1', [])],
      ['Flat 1', { ...row('flat', 'Flat 1', ['low']), supportsEffort: false }],
    ] as const) {
      const picked = mount({ catalog: [OPUS, HAIKU, old] });
      await click('[data-chip="model"]');
      await click(modelRow(name));
      expect(picked.calls.model).toHaveBeenCalledWith(old.value);
      expect(all('[role="menu"]')).toEqual([]);
      await cleanup();
    }

    const other = mount({ onpickEffort: undefined, onpickUltracode: undefined });
    await click('[data-chip="model"]');
    await click(modelRow('Haiku 5.5'));
    expect(other.calls.model).toHaveBeenCalledWith('haiku');
    expect(all('[role="menu"]')).toEqual([]);
  });

  it('has no effort where the model has no levels or the caller takes none', async () => {
    mount({ onpickEffort: undefined, onpickUltracode: undefined });
    await click('[data-chip="model"]');
    expect(segments()).toEqual([]);
    expect(all('[role="menuitemcheckbox"]')).toEqual([]);
    await cleanup();
    mount({ catalog: [row('old', 'Old 1', [])], model: 'old' });
    expect(one('[data-chip="model"]').getAttribute('aria-label')).toBe('Model: Old 1');
    await click('[data-chip="model"]');
    expect(segments()).toEqual([]);
  });
});

describe('the earlier versions, behind "More models"', () => {
  const OPUS_48 = row('claude-opus-4-8', 'Opus 4.8', ['low', 'medium', 'high', 'xhigh', 'max']);
  const DEFAULT = {
    ...row('default', 'Default (recommended)', OPUS.supportedEffortLevels),
    resolvedModel: 'claude-opus',
  };
  /** The model rows' words: the name, what stands after it, what it is for. */
  const names = () =>
    all('[role="menuitemradio"]')
      .filter((r) => !r.closest('[data-menu-segments]'))
      .map((r) => r.textContent?.replace(/\s+/gu, ' ').trim());

  it('lists the newest of each family; More models shows the others and picks nothing', async () => {
    const { calls } = mount({ catalog: [DEFAULT, OPUS, OPUS_48, HAIKU] });
    await click('[data-chip="model"]');
    expect(names()).toEqual([
      'Opus 5.5 Default Most capable for complex work',
      'Haiku 5.5 up to High',
      t('model.more'),
    ]);
    await click(modelRow(t('model.more')));
    expect(calls.model).not.toHaveBeenCalled();
    expect(all('[role="menu"]')).not.toEqual([]);
    expect(names()).toEqual([
      'Opus 5.5 Default Most capable for complex work',
      'Haiku 5.5 up to High',
      t('model.fewer'),
      'Opus 4.8',
    ]);
    expect(modelRow(t('model.fewer')).getAttribute('aria-checked')).toBe('false');
    await click(modelRow('Opus 4.8'));
    expect(calls.model).toHaveBeenCalledWith('claude-opus-4-8');
    // A new opening hides them again, unless one of them is picked.
    await press('Escape');
    await click('[data-chip="model"]');
    expect(names()).toContain('Opus 4.8');
    expect(modelRow('Opus 4.8').getAttribute('aria-checked')).toBe('true');
    await press('Escape');
    await cleanup();
    mount({ catalog: [DEFAULT, OPUS, OPUS_48, HAIKU] });
    await click('[data-chip="model"]');
    expect(names()).not.toContain('Opus 4.8');
  });

  it('has no More models where the catalog lists the newest alone', async () => {
    mount();
    await click('[data-chip="model"]');
    expect(names()).toEqual(['Opus 5.5 Most capable for complex work', 'Haiku 5.5 up to High']);
  });
});

describe('Ultracode, under the effort', () => {
  it('switches with the level unchanged, and the plate names it while it is on', async () => {
    const { calls, props } = mount();
    await click('[data-chip="model"]');
    expect(ultracodeRow().textContent).toContain(
      `${t('effort.ultracode.hint')} · ${t('effort.ultracode.needs', { level: 'Extra high' })}`,
    );
    expect([ultracodeRow().getAttribute('aria-checked'), switchMark()]).toEqual(['false', 'off']);
    await click(ultracodeRow());
    expect(calls.ultracode).toHaveBeenCalledWith(true);
    expect(calls.effort).not.toHaveBeenCalled();
    // A pick closes the menu, as a level's does.
    expect(all('[role="menu"]')).toEqual([]);
    props.ultracode = true;
    await settle();
    expect(one('[data-chip="model"]').getAttribute('aria-label')).toBe(
      'Model: Opus 5.5 · Medium · Ultracode',
    );
    expect(plateWords()).toBe('Opus 5.5 · Medium · Ultracode');
    await click('[data-chip="model"]');
    expect([ultracodeRow().getAttribute('aria-checked'), switchMark()]).toEqual(['true', 'on']);
    await click(ultracodeRow());
    expect(calls.ultracode).toHaveBeenLastCalledWith(false);
  });

  it('stays, faded, where the model cannot have it, says why, and takes no click', async () => {
    const { calls } = mount({ model: 'haiku', effort: 'high' });
    await click('[data-chip="model"]');
    expect(ultracodeRow().getAttribute('aria-disabled')).toBe('true');
    expect(ultracodeRow().getAttribute('aria-description')).toBe(t('effort.ultracode.off'));
    await click(ultracodeRow());
    expect(calls.ultracode).not.toHaveBeenCalled();
    expect(all('[role="menu"]')).not.toEqual([]);
    await cleanup();
    // Before the models are read it waits for them.
    mount({ catalog: [], model: null });
    await click('[data-chip="model"]');
    expect(ultracodeRow().getAttribute('aria-description')).toBe(t('effort.ultracode.unknown'));
  });

  it('shows a pick of it that the model cannot have, and a click takes the pick back', async () => {
    const { calls } = mount({ model: 'haiku', effort: 'high', ultracode: true });
    // Never shown as on: the plate does not name it.
    expect(plateWords()).toBe('Haiku 5.5 · High');
    await click('[data-chip="model"]');
    // Off, but not as plainly off either: its switch holds a dot, and it still acts.
    expect([ultracodeRow().getAttribute('aria-checked'), switchMark()]).toEqual(['false', 'held']);
    expect(ultracodeRow().getAttribute('aria-disabled')).not.toBe('true');
    expect(ultracodeRow().hasAttribute('data-why')).toBe(false);
    expect(ultracodeRow().getAttribute('aria-description')).toBe(t('effort.ultracode.held'));
    await click(ultracodeRow());
    expect(calls.ultracode).toHaveBeenCalledWith(false);
  });

  it('waits while a pick goes, and spins while its own goes', async () => {
    const { calls, props } = mount();
    await click('[data-chip="model"]');
    // A pick of the open menu goes (the plate opens nothing while one does).
    props.waiting = true;
    await settle();
    expect(ultracodeRow().getAttribute('aria-description')).toBe(t('composer.why.wait'));
    await click(ultracodeRow());
    expect(calls.ultracode).not.toHaveBeenCalled();
    props.ultracodePending = true;
    await settle();
    expect(ultracodeRow().getAttribute('aria-busy')).toBe('true');
    expect(ultracodeRow().hasAttribute('data-why')).toBe(false);
  });

  it('is reached from the effort with Down, and Up goes back to the current level', async () => {
    mount();
    one('[data-chip="model"]').focus();
    await press('Enter');
    await press('End');
    expect(focused()).toContain('Ultracode');
    await press('ArrowUp');
    expect(focused()).toBe('Medium');
    await press('ArrowRight');
    await press('ArrowDown');
    expect(focused()).toContain('Ultracode');
  });
});

describe('where the plates open their menus', () => {
  /** Where the open menu stands: what the floating layer moved it to. */
  const menuAt = () =>
    document.querySelector<HTMLElement>('[data-bits-floating-content-wrapper]')?.style.transform;

  it('at the plate, over it, its left at the plate’s; not at the composer', async () => {
    const nothing = () => {};
    for (const [chip, open] of [
      ['model', () => mount()],
      ['mode', () => show(PermissionMenu, { mode: 'default', model: null, onpick: nothing })],
      [
        'start',
        () =>
          show(StartMenu, {
            project: { name: 'atlas', path: 'D:\\code\\atlas' },
            worktrees: [],
            worktree: null,
            head: 'main',
            onworktree: nothing,
            onnewworktree: nothing,
            onretryworktrees: nothing,
          }),
      ],
    ] as const) {
      document.body.setAttribute('data-composer-root', '');
      open();
      const plate = one(`[data-chip="${chip}"]`);
      vi.spyOn(plate, 'getBoundingClientRect').mockImplementation(() => new DOMRect(300, 500, 120, 28));
      vi.spyOn(document.body, 'getBoundingClientRect').mockImplementation(
        () => new DOMRect(100, 380, 700, 160),
      );
      await click(plate);
      await settle();
      // Its foot 6 px over the plate's top (the panel has no height here).
      expect(menuAt()).toBe('translate(300px, 494px)');
      await cleanup();
      vi.restoreAllMocks();
      document.body.removeAttribute('data-composer-root');
    }
  });
});
