// The static HTML view's stage: a next document is drawn unseen under the one that shows, which stays
// until the next one loaded; a newer one makes the one on its way go.

import { parseHTML } from 'linkedom';
import { describe, expect, it } from 'vitest';
import { drawInto } from './stage';

function page() {
  const { document, Event: PageEvent } = parseHTML(
    '<!doctype html><html><body><main id="stage"></main></body></html>',
  );
  const stage = document.getElementById('stage') as unknown as HTMLElement;
  const frames = () =>
    [...stage.querySelectorAll('iframe')].map((f) => ({
      title: f.getAttribute('title'),
      coming: f.classList.contains('coming'),
    }));
  const loaded = (title: string) =>
    stage.querySelector(`iframe[title="${title}"]`)?.dispatchEvent(new PageEvent('load'));
  return { stage, frames, loaded };
}

describe('the stage', () => {
  it('shows the first document at once', async () => {
    const { stage, frames } = page();
    expect(await drawInto(stage, '<p>one</p>', 'one', () => true)).toBe(true);
    expect(frames()).toEqual([{ title: 'one', coming: false }]);
  });

  it('keeps the document that shows until the next one loaded', async () => {
    const { stage, frames, loaded } = page();
    await drawInto(stage, '<p>one</p>', 'one', () => true);
    const next = drawInto(stage, '<p>two</p>', 'two', () => true);
    expect(frames()).toEqual([
      { title: 'one', coming: false },
      { title: 'two', coming: true },
    ]);
    loaded('two');
    expect(await next).toBe(true);
    expect(frames()).toEqual([{ title: 'two', coming: false }]);
  });

  it('drops a document on its way for a newer one, the one that shows staying', async () => {
    const { stage, frames, loaded } = page();
    await drawInto(stage, '<p>one</p>', 'one', () => true);
    let latest = 2;
    const two = drawInto(stage, '<p>two</p>', 'two', () => latest === 2);
    latest = 3;
    const three = drawInto(stage, '<p>three</p>', 'three', () => latest === 3);
    expect(frames()).toEqual([
      { title: 'one', coming: false },
      { title: 'three', coming: true },
    ]);
    loaded('three');
    expect(await three).toBe(true);
    expect(frames()).toEqual([{ title: 'three', coming: false }]);
    // The one that was dropped never loads, and never shows.
    expect(await Promise.race([two, Promise.resolve('waiting')])).toBe('waiting');
  });
});
