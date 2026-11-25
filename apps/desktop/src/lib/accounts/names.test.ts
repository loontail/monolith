// An account's short name and letter (docs/design/redesign/accounts-settings.md 2.10).

import { expect, it } from 'vitest';
import type { ProfileView } from '$lib/runtime/types';
import { letter, shortName } from './names';

const account = (id: string, label: string, providerId = 'claude') =>
  ({ profile: { id, label, providerId } }) as ProfileView;

it('leaves out the provider’s word where what is left names one account', () => {
  const all = [account('a', 'Claude Personal'), account('b', 'Claude Work'), account('c', 'Claude Client')];
  expect(all.map((v) => shortName(v, all))).toEqual(['Personal', 'Work', 'Client']);
  expect(all.map((v) => letter(v, all))).toEqual(['P', 'W', 'C']);
});

it('keeps the label where the word is not in front, or the rest is another account’s name', () => {
  const all = [
    account('a', 'Claude Work'),
    account('b', 'Work'),
    account('c', 'Claude Code (existing)'),
    account('d', 'Claude'),
    account('e', 'Claudette'),
    account('f', 'claude personal'),
  ];
  expect(all.map((v) => shortName(v, all))).toEqual([
    'Claude Work',
    'Work',
    'Code (existing)',
    'Claude',
    'Claudette',
    'personal',
  ]);
  expect(all.map((v) => letter(v, all))).toEqual(['C', 'W', 'C', 'C', 'C', 'P']);
  expect(letter(account('x', '  '), [])).toBe('?');
  expect(shortName(account('y', 'Claude Personal', 'other'), [])).toBe('Claude Personal');
});
