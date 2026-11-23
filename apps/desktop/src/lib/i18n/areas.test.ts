import { describe, expect, it } from 'vitest';
import { en, EN_AREAS } from './en';
import { area, ownerOf } from './en/area';

describe('dictionary areas (W2-00b)', () => {
  const areas = Object.entries(EN_AREAS);

  it('joins every area into the dictionary, with no key in two areas', () => {
    const total = areas.reduce((n, [, a]) => n + Object.keys(a.strings).length, 0);
    expect(Object.keys(en).length).toBe(total);
    for (const [, a] of areas)
      for (const [key, value] of Object.entries(a.strings)) expect(en[key as keyof typeof en]).toBe(value);
  });

  it('keeps each key in the area owning its longest prefix', () => {
    for (const [name, a] of areas)
      for (const key of Object.keys(a.strings)) expect(ownerOf(key, EN_AREAS), key).toBe(name);
  });

  it('gives every prefix one owner, ending in a dot', () => {
    const seen = new Map<string, string>();
    for (const [name, a] of areas)
      for (const prefix of a.prefixes) {
        expect(prefix, name).toMatch(/^[a-zA-Z0-9.]+\.$/);
        expect(seen.get(prefix), prefix).toBeUndefined();
        seen.set(prefix, name);
      }
  });

  it('resolves ownership by the longest prefix', () => {
    const areasForTest = {
      chat: area(['chat.'], {}),
      sidebar: area(['chat.state.'], {}),
    };
    expect(ownerOf('chat.state.idle', areasForTest)).toBe('sidebar');
    expect(ownerOf('chat.title', areasForTest)).toBe('chat');
    expect(ownerOf('chatter.x', areasForTest)).toBeNull();
  });
});
