// A read put off while its view is kept behind another tab, done once it shows.

import { afterEach, describe, expect, it } from 'vitest';
import { isKept, whenShown } from './keptView';

afterEach(() => document.body.replaceChildren());

const settle = () => new Promise((done) => setTimeout(done, 0));

describe('whenShown', () => {
  it('runs at once where nothing keeps it, and once the view shows where one does', async () => {
    document.body.innerHTML = '<div id="tab" data-kept><section id="outer"><p id="el"></p></section></div>';
    const tab = document.getElementById('tab') as HTMLElement;
    const el = document.getElementById('el') as HTMLElement;
    const ran: string[] = [];
    whenShown(tab.parentElement as HTMLElement, () => ran.push('page'));
    whenShown(el, () => ran.push('kept'));
    expect([ran, isKept(el)]).toEqual([['page'], true]);
    // Kept further up as well: it waits for that one too.
    document.getElementById('outer')?.setAttribute('data-kept', '');
    tab.removeAttribute('data-kept');
    await settle();
    expect(ran).toEqual(['page']);
    document.getElementById('outer')?.removeAttribute('data-kept');
    await settle();
    expect([ran, isKept(el)]).toEqual([['page', 'kept'], false]);
  });

  it('runs nothing once cancelled', async () => {
    document.body.innerHTML = '<div id="tab" data-kept><p id="el"></p></div>';
    const ran: string[] = [];
    const cancel = whenShown(document.getElementById('el') as HTMLElement, () => ran.push('kept'));
    cancel();
    document.getElementById('tab')?.removeAttribute('data-kept');
    await settle();
    expect(ran).toEqual([]);
  });
});
