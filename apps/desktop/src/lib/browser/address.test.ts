// The address field's rules (browser.md 2.2): what its list offers, and Enter and Esc where no row
// took them. Nothing is sent before an engine is picked.

import { describe, expect, it } from 'vitest';
import { addressKey, addressRows, AddressState, ENGINES, type AddressContext } from './address.svelte';

const SERVERS = [
  { host: 'localhost:5173', project: 'atlas' },
  { host: 'localhost:8080', project: 'billing-api' },
];
const blank: AddressContext = { blank: true, engine: 'ask', servers: SERVERS };
const page: AddressContext = { blank: false, engine: 'ask', servers: SERVERS };

const values = (text: string, ctx: AddressContext) => addressRows(text, ctx).rows.map((r) => r.value);

describe('the rows under the address', () => {
  it('offers the projects’ servers on a blank tab, and nothing over a page', () => {
    expect(addressRows('', blank)).toEqual({
      searchWith: false,
      rows: [
        { kind: 'server', value: 'server:localhost:5173', host: 'localhost:5173', project: 'atlas' },
        { kind: 'server', value: 'server:localhost:8080', host: 'localhost:8080', project: 'billing-api' },
      ],
    });
    expect(values('', page)).toEqual([]);
    // None running: no list, the tab is blank.
    expect(values('', { ...blank, servers: [] })).toEqual([]);
  });

  it('keeps the servers whose address or project has what is typed', () => {
    expect(values('localhost:80', blank)).toEqual(['server:localhost:8080']);
    expect(values('localhost', blank)).toHaveLength(2);
    expect(values('example.org', blank)).toEqual([]);
    // An address over a page has nothing to offer.
    expect(values('localhost', page)).toEqual([]);
  });

  it('asks which engine words go to while none is set', () => {
    const asked = addressRows('svelte runes', page);
    expect(asked.searchWith).toBe(true);
    expect(asked.rows.map((r) => (r.kind === 'engine' ? r.label : ''))).toEqual([
      'DuckDuckGo',
      'Google',
      'Bing',
    ]);
    expect(addressRows('svelte runes', blank).searchWith).toBe(true);
  });

  it('offers the one search once an engine is set', () => {
    expect(addressRows(' svelte runes ', { ...page, engine: 'google' })).toEqual({
      searchWith: false,
      rows: [{ kind: 'search', value: 'search', text: 'svelte runes', engine: 'Google' }],
    });
  });

  it('offers nothing for what is no address and no words', () => {
    expect(values('java script:\u0007', blank)).toEqual([]);
  });

  it('names three engines; no address of one is here', () => {
    expect(ENGINES.map((e) => e.id)).toEqual(['duckduckgo', 'google', 'bing']);
    expect(JSON.stringify(ENGINES)).not.toMatch(/https?:|%s/u);
  });
});

describe('Enter and Esc in the address', () => {
  it('goes with Enter, but words that wait for an engine only highlight the first one', () => {
    expect(addressKey({ key: 'Enter', open: false, ask: false })).toBe('go');
    expect(addressKey({ key: 'Enter', open: true, ask: false })).toBe('go');
    expect(addressKey({ key: 'Enter', open: true, ask: true })).toBe('first');
    expect(addressKey({ key: 'Enter', open: false, ask: true })).toBe('first');
  });

  it('closes the list with the first Esc, and puts the address back with the next', () => {
    expect(addressKey({ key: 'Escape', open: true, ask: false })).toBe('close');
    expect(addressKey({ key: 'Escape', open: false, ask: false })).toBe('restore');
  });

  it('leaves every other key to the field', () => {
    for (const key of ['ArrowDown', 'Tab', 'a', ' '])
      expect(addressKey({ key, open: true, ask: true }), key).toBeNull();
  });

  it('opens the list again when something is typed', () => {
    const state = new AddressState();
    state.closed = true;
    state.typed();
    expect(state.closed).toBe(false);
  });
});
