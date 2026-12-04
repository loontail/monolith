// The window's frame glows with the colour of the project in view, the one the side bar lists, and
// with the stone's own light when there is none; it never changes as the window loses the focus or
// gets it back.

import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { frameGlow, tintFrame } from '$lib/frame';
import { followGlass } from '$lib/glass';
import { identityMark, IDENTITY_COLORS } from '$lib/identity';
import { projectColor } from '$lib/projects/look';
import { app, layout, ui } from '$lib/stores';
import { project } from '$lib/testing';
import { followFrame } from './projectInView.svelte';
import { side } from './sideState.svelte';

const root = () => document.documentElement;
/** The glow on the root element, by theme; empty where it is the stone's own. */
const glow = () => ({
  dark: root().style.getPropertyValue('--project-dark'),
  light: root().style.getPropertyValue('--project-light'),
});
const of = (id: string) => frameGlow(projectColor(project(id).path));

beforeEach(() => {
  app.projects = [project('p1', 'atlas'), project('p2', 'billing')];
  app.sessions = [];
  app.loaded = app.chatsRead = app.projectsRead = true;
  side.picked = null;
});
afterEach(() => {
  layout.forget();
  app.projects = [];
  app.loaded = app.chatsRead = app.projectsRead = false;
  side.picked = null;
  tintFrame(root(), null);
});

describe('the glow of a colour', () => {
  it('is its deep tone in Dusk and its tile’s light pastel in Fog, for every colour of the palette', () => {
    for (const { value } of IDENTITY_COLORS) {
      const mark = identityMark(value);
      expect(frameGlow(value)).toEqual({ dark: mark.edge, light: mark.tile.light.from });
      expect(frameGlow(value.toUpperCase())).toEqual(frameGlow(value));
    }
  });

  it('is the stone’s own without a project or for a colour not of the palette', () => {
    expect(frameGlow(null)).toBeNull();
    expect(frameGlow('#123456')).toBeNull();
    tintFrame(root(), '#123456');
    expect(glow()).toEqual({ dark: '', light: '' });
  });
});

describe('the frame', () => {
  it('follows the project in view, and the one picked in the switcher', () => {
    const stop = followFrame(root());
    flushSync();
    // At the start the first project is listed.
    expect(glow()).toEqual(of('p1'));
    expect(of('p1')).not.toEqual(of('p2'));
    ui.openProject('p2');
    flushSync();
    expect(glow()).toEqual(of('p2'));
    side.show('p1');
    flushSync();
    expect(glow()).toEqual(of('p1'));
    // No project at all: the stone's own light.
    app.projects = [];
    flushSync();
    expect(glow()).toEqual({ dark: '', light: '' });
    app.projects = [project('p2', 'billing')];
    flushSync();
    expect(glow()).toEqual(of('p2'));
    stop();
    expect(glow()).toEqual({ dark: '', light: '' });
  });

  it('has no glow of a project before the lists are read', () => {
    app.loaded = false;
    const stop = followFrame(root());
    flushSync();
    expect(glow()).toEqual({ dark: '', light: '' });
    stop();
  });

  it('stays as it is when the window loses the focus and gets it back', () => {
    vi.useFakeTimers();
    const glass = followGlass(
      root(),
      () =>
        ({ matches: false, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList,
    );
    const stop = followFrame(root());
    flushSync();
    const drawn = () => [...root().attributes].map((a) => `${a.name}=${a.value}`).sort();
    const before = drawn();
    expect(before.some((a) => a.startsWith('data-glass'))).toBe(true);
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    window.dispatchEvent(new Event('blur'));
    vi.runAllTimers();
    flushSync();
    expect(drawn()).toEqual(before);
    window.dispatchEvent(new Event('focus'));
    vi.runAllTimers();
    flushSync();
    expect(drawn()).toEqual(before);
    stop();
    glass.stop();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });
});
