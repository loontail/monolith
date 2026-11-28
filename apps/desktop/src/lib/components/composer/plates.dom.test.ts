// The row under the composer's field: the model plate opens one menu, the models and under them the
// effort switch, whose levels a model does not have stay in it, faded, and say why; Left and Right
// move along the switch, Up leaves it, the keys come into it on the current level; the line under it
// says what a level does. Ultracode is a switch of its own that leaves the level as it is.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { $, all, cleanup, click, focused, press, settle, show } from '$lib/components/ui/dom';
import { i18n } from '$lib/i18n/index.svelte';
import type { ModelInfo } from '$lib/runtime/types';
import ModelMenu from './ModelMenu.svelte';
import UltracodeToggle from './UltracodeToggle.svelte';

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
const OPUS = row('opus', 'Opus 5.5', ['low', 'medium', 'high', 'xhigh', 'max']);
const HAIKU = row('haiku', 'Haiku 5.5', ['low', 'medium', 'high']);

function mount(over: Record<string, unknown> = {}) {
  const calls = { model: vi.fn(), effort: vi.fn() };
  show(ModelMenu, {
    catalog: [OPUS, HAIKU],
    model: 'opus',
    effort: 'medium',
    onpick: calls.model,
    onpickEffort: calls.effort,
    onretry: () => {},
    ...over,
  });
  return calls;
}

const segments = () => all('[data-menu-segments] [role="menuitemradio"]');
const segment = (name: string) => {
  const el = segments().find((s) => s.textContent?.trim() === name);
  if (!el) throw new Error(`no level ${name}`);
  return el;
};
const hint = () => $('[data-segments-hint]').textContent?.trim();

afterEach(cleanup);

describe('the model plate', () => {
  it('says the model and its level, and opens the models with the effort under them', async () => {
    mount();
    expect($('[data-chip="model"]').getAttribute('aria-label')).toBe('Model: Opus 5.5 · Medium');
    await click('[data-chip="model"]');
    expect(segments().map((s) => s.textContent?.trim())).toEqual([
      'Default',
      'Low',
      'Medium',
      'High',
      'Extra high',
      'Max',
    ]);
    expect(segment('Medium').getAttribute('aria-checked')).toBe('true');
    // The line under the switch: the current level, until the pointer is at another.
    expect(hint()).toBe(t('effort.hintLine', { level: 'Medium', hint: t('effort.medium.hint') }));
    segment('High').dispatchEvent(new PointerEvent('pointerenter'));
    await settle();
    expect(hint()).toBe(t('effort.hintLine', { level: 'High', hint: t('effort.high.hint') }));
  });

  it('picks a level, and Default as none', async () => {
    const calls = mount();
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
    const calls = mount({ model: 'haiku', effort: 'high' });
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
    $('[data-chip="model"]').focus();
    await press('Enter');
    expect(focused()).toContain('Opus 5.5');
    // Down past the last model: the current level, not the first one.
    await press('ArrowDown');
    await press('ArrowDown');
    expect(focused()).toBe('Medium');
    await press('ArrowRight');
    expect(focused()).toBe('High');
    expect(hint()).toBe(t('effort.hintLine', { level: 'High', hint: t('effort.high.hint') }));
    await press('ArrowLeft');
    await press('ArrowLeft');
    expect(focused()).toBe('Low');
    await press('ArrowUp');
    expect(focused()).toContain('Haiku 5.5');
  });

  it('has no effort where the model has no levels or the caller takes none', async () => {
    mount({ onpickEffort: undefined });
    await click('[data-chip="model"]');
    expect(segments()).toEqual([]);
    await cleanup();
    mount({ catalog: [row('old', 'Old 1', [])], model: 'old' });
    expect($('[data-chip="model"]').getAttribute('aria-label')).toBe('Model: Old 1');
    await click('[data-chip="model"]');
    expect(segments()).toEqual([]);
  });
});

describe('the Ultracode switch', () => {
  it('switches with the level unchanged, and is pressed only where the model has it', async () => {
    const pick = vi.fn();
    show(UltracodeToggle, { model: OPUS, effort: 'medium', ultracode: false, onpick: pick });
    const plate = $('[data-chip="ultracode"]');
    expect(plate.getAttribute('aria-pressed')).toBe('false');
    await click(plate);
    expect(pick).toHaveBeenCalledWith({ effort: 'medium', ultracode: true });
    await cleanup();
    const off = vi.fn();
    show(UltracodeToggle, { model: HAIKU, effort: 'medium', ultracode: true, onpick: off });
    expect($('[data-chip="ultracode"]').getAttribute('aria-pressed')).toBe('false');
    await click('[data-chip="ultracode"]');
    expect(off).not.toHaveBeenCalled();
  });
});
