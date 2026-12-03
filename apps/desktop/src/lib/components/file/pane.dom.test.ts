// A file's tab is a pane: its head keeps its foot line while a view stands in columns under it or
// shows a frame (`keepsLine`), and shows it while anything under it is scrolled (`scrollsUnder`),
// the scrollers of views the tab does not draw too.

import { afterEach, describe, expect, it } from 'vitest';
import { keepsLine, scrollsUnder } from './pane';

afterEach(() => {
  document.body.replaceChildren();
});

/** A pane, with a body for its views and a scroller in it. */
function pane() {
  const root = document.createElement('section');
  root.setAttribute('data-pane', '');
  const body = document.createElement('div');
  const scroller = document.createElement('div');
  body.append(scroller);
  root.append(body);
  document.body.append(root);
  return { root, body, scroller };
}

function scroll(el: HTMLElement, top: number): void {
  el.scrollTop = top;
  // As the browser's: a scroll event does not bubble.
  el.dispatchEvent(new Event('scroll'));
}

/** MutationObserver's records are delivered as a microtask. */
const delivered = () => new Promise<void>((resolve) => queueMicrotask(resolve));

describe('a file’s pane', () => {
  it('keeps its head’s line while a side list or the other side stands, and lets it go after the last', () => {
    const { root, body } = pane();
    const outline = document.createElement('nav');
    const sides = document.createElement('div');
    body.append(outline, sides);
    const endOutline = keepsLine(outline);
    const endSides = keepsLine(sides);
    expect(root.hasAttribute('data-split')).toBe(true);
    endOutline?.();
    expect(root.hasAttribute('data-split')).toBe(true);
    endSides?.();
    expect(root.hasAttribute('data-split')).toBe(false);
  });

  it('marks nothing for a view outside any pane', () => {
    const lone = document.createElement('nav');
    document.body.append(lone);
    expect(keepsLine(lone)).toBeUndefined();
    expect(document.querySelectorAll('[data-split]')).toHaveLength(0);
  });

  it('shows the line while a scroller it holds is away from its top, one it did not draw too', () => {
    const { root, body, scroller } = pane();
    const end = scrollsUnder(body);
    expect(root.hasAttribute('data-scrolled')).toBe(false);
    scroll(scroller, 40);
    expect(root.hasAttribute('data-scrolled')).toBe(true);
    scroll(scroller, 0);
    expect(root.hasAttribute('data-scrolled')).toBe(false);
    scroll(scroller, 12);
    end?.();
    // The views went with the body: the line goes too.
    expect(root.hasAttribute('data-scrolled')).toBe(false);
  });

  it('lets the line go with a scroller that leaves while scrolled', async () => {
    const { root, body, scroller } = pane();
    const end = scrollsUnder(body);
    scroll(scroller, 30);
    expect(root.hasAttribute('data-scrolled')).toBe(true);
    scroller.remove();
    await delivered();
    expect(root.hasAttribute('data-scrolled')).toBe(false);
    end?.();
  });

  it('hears nothing once its body is gone', () => {
    const { root, body, scroller } = pane();
    const end = scrollsUnder(body);
    end?.();
    scroll(scroller, 30);
    expect(root.hasAttribute('data-scrolled')).toBe(false);
  });
});
