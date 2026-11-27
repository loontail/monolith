// @vitest-environment happy-dom
// The registry of what floats over the app (docs/design/redesign/design-system.md 5.7).

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Overlays, overlay, overlays } from './overlays.svelte';

/** The browser's ResizeObserver, fired by hand. */
class Sizes {
  static all: Sizes[] = [];
  readonly seen = new Set<Element>();
  constructor(readonly fire: () => void) {
    Sizes.all.push(this);
  }
  observe(el: Element) {
    this.seen.add(el);
  }
  unobserve(el: Element) {
    this.seen.delete(el);
  }
  disconnect() {
    this.seen.clear();
  }
  static resize(el: Element) {
    for (const s of Sizes.all) if (s.seen.has(el)) s.fire();
  }
}

const div = () => document.body.appendChild(document.createElement('div'));

beforeEach(() => {
  Sizes.all = [];
  vi.stubGlobal('ResizeObserver', Sizes);
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('the registry', () => {
  it('lists what is mounted, in the order it opened', () => {
    const r = new Overlays();
    const [menu, dialog] = [div(), div()];
    const removeMenu = r.add(menu, { kind: 'menu', radius: 12 });
    const removeDialog = r.add(dialog, { kind: 'dialog', radius: 14 });
    expect(r.list.map((o) => [o.el, o.kind, o.radius])).toEqual([
      [menu, 'menu', 12],
      [dialog, 'dialog', 14],
    ]);
    removeMenu();
    expect(r.list.map((o) => o.el)).toEqual([dialog]);
    removeDialog();
    removeDialog();
    expect(r.list).toEqual([]);
  });

  it('says when an overlay comes, goes or changes its size', () => {
    const r = new Overlays();
    const told = vi.fn();
    const stop = r.onchange(told);
    const el = div();
    const remove = r.add(el, { kind: 'popover', radius: 12 });
    expect(told).toHaveBeenCalledTimes(1);
    Sizes.resize(el);
    expect(told).toHaveBeenCalledTimes(2);
    remove();
    expect(told).toHaveBeenCalledTimes(3);
    Sizes.resize(el);
    expect(told).toHaveBeenCalledTimes(3);
    stop();
    r.add(el, { kind: 'popover', radius: 12 })();
    expect(told).toHaveBeenCalledTimes(3);
  });

  it('says when a floating element is placed elsewhere', async () => {
    const r = new Overlays();
    const wrapper = div();
    wrapper.setAttribute('data-bits-floating-content-wrapper', '');
    const el = wrapper.appendChild(document.createElement('div'));
    const told = vi.fn();
    const remove = r.add(el, { kind: 'menu', radius: 12 });
    r.onchange(told);
    wrapper.style.transform = 'translate(40px, 60px)';
    await vi.waitFor(() => expect(told).toHaveBeenCalled());
    remove();
    told.mockClear();
    wrapper.style.transform = 'translate(0px, 0px)';
    await new Promise((done) => setTimeout(done, 20));
    expect(told).not.toHaveBeenCalled();
  });

  it('a listener may stop itself and add another while it is told', () => {
    const r = new Overlays();
    const second = vi.fn();
    const stop = r.onchange(() => {
      stop();
      r.onchange(second);
    });
    r.add(div(), { kind: 'menu', radius: 12 });
    expect(second).not.toHaveBeenCalled();
    r.add(div(), { kind: 'menu', radius: 12 });
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('closes menus and popovers, the newest first, and nothing else', () => {
    const r = new Overlays();
    const closed: string[] = [];
    const kinds = ['sheet', 'dialog', 'popover', 'menu', 'notice', 'tooltip'] as const;
    for (const kind of kinds) r.add(div(), { kind, radius: 12, close: () => closed.push(kind) });
    r.closeFloating();
    expect(closed).toEqual(['menu', 'popover']);
  });

  it('a close that removes the overlay at once does not stop the others', () => {
    const r = new Overlays();
    const gone: string[] = [];
    const first = r.add(div(), { kind: 'popover', radius: 12, close: () => (first(), gone.push('popover')) });
    const second = r.add(div(), { kind: 'menu', radius: 12, close: () => (second(), gone.push('menu')) });
    r.closeFloating();
    expect(gone).toEqual(['menu', 'popover']);
    expect(r.list).toEqual([]);
  });
});

describe('the attachment', () => {
  it('registers its element while it is mounted', () => {
    const el = div();
    const close = vi.fn();
    const remove = overlay('menu', 12, close)(el);
    expect(overlays.list.map((o) => o.el)).toEqual([el]);
    overlays.closeFloating();
    expect(close).toHaveBeenCalledTimes(1);
    if (typeof remove === 'function') remove();
    expect(overlays.list).toEqual([]);
  });
});

describe('the primitives', () => {
  const ui = join(import.meta.dirname, 'components', 'ui');
  /** The folders from before the redesign, and what only tests use. */
  const LEFT = [
    'alert-dialog',
    'button',
    'dialog',
    'dropdown-menu',
    'fixtures',
    'kbd',
    'popover',
    'tabs',
    'tooltip',
  ];
  const files = readdirSync(ui)
    .filter((name) => !LEFT.includes(name))
    .flatMap((name) => {
      const path = join(ui, name);
      return statSync(path).isDirectory() ? readdirSync(path).map((n) => join(name, n)) : [name];
    })
    .filter((name) => name.endsWith('.svelte'))
    .map((name) => ({ name, text: readFileSync(join(ui, name), 'utf8') }));
  const floats = files.filter((f) => /\.Portal\b|data-overlay=/.test(f.text));

  it('that float are known', () => {
    expect(floats.map((f) => f.name.replaceAll('\\', '/')).sort()).toEqual([
      'Dialog.svelte',
      'Lightbox.svelte',
      'NoticeCard.svelte',
      'PopoverContent.svelte',
      'TipLayer.svelte',
      'Window.svelte',
      'menu/ContextMenuContent.svelte',
      'menu/MenuContent.svelte',
      'menu/MenuSubContent.svelte',
    ]);
  });

  it.each(floats)('$name registers itself as what it says it is', ({ text }) => {
    const said = [...text.matchAll(/(?<=\s)data-overlay="([a-z]+)"/g)].map((m) => m[1]);
    const added = [...text.matchAll(/\{@attach overlay\('([a-z]+)'/g)].map((m) => m[1]);
    expect(said.length).toBe(1);
    expect(added).toEqual(said);
    // Esc in it is its own; a tooltip and a notice take none.
    expect(text.includes('data-own-esc')).toBe(!['tooltip', 'notice'].includes(said[0] ?? ''));
  });

  it('close by the state of their root, never by a synthetic key', () => {
    for (const f of files) expect(f.text, f.name).not.toMatch(/new KeyboardEvent/);
  });
});
