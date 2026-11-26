import { describe, expect, it } from 'vitest';
import labels from '../../../../../fixtures/accounts/labels.json';
import type { ProfileView } from '$lib/runtime/types';
import { accountLetter, defaultLabel, labelProblem, planKind, planText, shortName } from './names';

const named = (id: string, label: string) => ({ profile: { id, label } });

describe('the letter of an account', () => {
  it('is the first one of its name, the vendor word aside', () => {
    expect(accountLetter('Claude Personal')).toBe('P');
    expect(accountLetter('claude work')).toBe('W');
    expect(accountLetter('Work')).toBe('W');
    expect(accountLetter('  Личный ')).toBe('Л');
    expect(accountLetter('(dev) one')).toBe('D');
    expect(accountLetter('2nd')).toBe('2');
  });

  it('is there for every label', () => {
    expect(accountLetter('Claude')).toBe('C');
    expect(accountLetter('Claude ')).toBe('C');
    expect(accountLetter('Claudette')).toBe('C');
    expect(accountLetter('--')).toBe('-');
    expect(accountLetter('')).toBe('?');
  });
});

describe('names (accounts-settings.md 2.10)', () => {
  it('are short without the vendor word, while that names one account', () => {
    const all = [named('a', 'Claude Personal'), named('b', 'Claude Work'), named('c', 'Work')];
    expect(shortName(all[0] as never, all)).toBe('Personal');
    expect(shortName(all[1] as never, all)).toBe('Claude Work');
    expect(shortName(all[2] as never, all)).toBe('Work');
    expect(shortName(named('d', 'Claude'), [named('d', 'Claude')])).toBe('Claude');
  });

  it('say the plan with the agent, or the agent alone', () => {
    const plan = (word: string, label: string, kind: 'personal' | 'organization' | 'unknown') =>
      ({ plan: { word, label, kind } }) as Pick<ProfileView, 'plan'>;
    expect(planText(plan('max', 'Max', 'personal'))).toBe('Claude Max');
    expect(planText({ plan: null })).toBe('Claude');
    expect(planKind(plan('team', 'Team', 'organization'))).toBe('organization');
    expect(planKind({ plan: null })).toBe('unknown');
  });

  it('of a new account are the first free one', () => {
    expect(defaultLabel([])).toBe('Claude Personal');
    expect(defaultLabel(['claude personal '])).toBe('Claude Work');
    expect(defaultLabel(['Claude Personal', 'Claude Work'])).toBe('Claude 3');
    expect(defaultLabel(['Claude Work', 'Claude 3'])).toBe('Claude Personal');
    expect(defaultLabel(['Claude Personal', 'Claude Work', 'Claude 3', 'Claude 4'])).toBe('Claude 5');
  });

  it('follow the core’s rule (fixtures/accounts/labels.json), and are not another account’s', () => {
    for (const { from } of labels.kept) expect(labelProblem(from, []), from).toBeNull();
    for (const text of labels.refused) expect(labelProblem(text, []), JSON.stringify(text)).not.toBeNull();
    expect(labelProblem('   ', [])).toBe('empty');
    expect(labelProblem('a'.repeat(41), [])).toBe('tooLong');
    expect(labelProblem('😀'.repeat(40), [])).toBeNull();
    expect(labelProblem('Claude‮Work', [])).toBe('unprintable');
    expect(labelProblem(' claude WORK ', ['Claude Work'])).toBe('taken');
    expect(labelProblem('Claude Work 2', ['Claude Work'])).toBeNull();
  });
});
