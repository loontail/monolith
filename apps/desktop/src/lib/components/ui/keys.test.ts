// Words that name keys: where the caps go, and what stays words.

import { describe, expect, it } from 'vitest';
import { keyParts } from './keys';

describe('a message that names keys', () => {
  it('is cut at each placeholder of keys, the other placeholders filled', () => {
    expect(keyParts('Saved only with {save}.', { save: ['Ctrl', 'S'] })).toEqual([
      { text: 'Saved only with ' },
      { keys: ['Ctrl', 'S'] },
      { text: '.' },
    ]);
    expect(
      keyParts('{enter} adds {what}; {esc} leaves', { enter: ['Enter'], esc: ['Esc'] }, { what: 'a path' }),
    ).toEqual([{ keys: ['Enter'] }, { text: ' adds a path; ' }, { keys: ['Esc'] }, { text: ' leaves' }]);
  });

  it('never makes caps of a value, nor of a name it has no keys for', () => {
    expect(keyParts('Saved as {name}', { save: ['Ctrl', 'S'] }, { name: '{save}' })).toEqual([
      { text: 'Saved as {save}' },
    ]);
    expect(keyParts('{constructor} and {save}', { save: [] })).toEqual([{ text: '{constructor} and ' }]);
  });
});
