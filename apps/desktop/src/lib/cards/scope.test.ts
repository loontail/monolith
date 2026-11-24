// The "Save for" picker of "always" rules (chat-structured.md 3; user decision 2026-11-23):
// the CLI's suggestion is the default, and only a scope the card offers is ever sent.
import { describe, expect, it } from 'vitest';
import type { InteractionRequest } from '$lib/runtime/types';
import { answerFor, optionGroups, ruleText } from './model';

const suggestion = JSON.stringify({
  type: 'addRules',
  rules: [{ toolName: 'Read', ruleContent: '//c/Users/<user>/notes/**' }],
  behavior: 'allow',
  destination: 'session',
  interrupt: false,
});

const request: Pick<InteractionRequest, 'options' | 'form'> = {
  form: null,
  options: [
    { id: 'allow-once', label: 'Allow once', kind: 'allowOnce', scope: null, detail: null, scopes: [] },
    {
      id: 'always-0',
      label: 'Allow Read(//c/Users/<user>/notes/**) for this chat',
      kind: 'allowSession',
      scope: 'session',
      detail: suggestion,
      scopes: ['session', 'localSettings', 'projectSettings', 'userSettings'],
    },
    {
      id: 'always-1',
      label: 'Allow, and switch to Accept edits for this chat',
      kind: 'allowSession',
      scope: 'session',
      detail: JSON.stringify({ type: 'setMode', mode: 'acceptEdits', destination: 'session' }),
      scopes: [],
    },
    { id: 'deny', label: 'Deny', kind: 'deny', scope: null, detail: null, scopes: [] },
  ],
};

describe('the scope picker on "always" rules', () => {
  it('offers the scopes the runtime listed, the suggestion first, and reads the rule', () => {
    const { always } = optionGroups(request);
    const [rule, mode] = always;
    expect(rule?.scopes.map((s) => s.raw)).toEqual([
      'session',
      'localSettings',
      'projectSettings',
      'userSettings',
    ]);
    expect(rule?.scopes.find((s) => s.raw === 'projectSettings')?.shared).toBe(true);
    expect(rule?.rule).toBe('Read(//c/Users/<user>/notes/**)');
    expect(mode?.scopes).toEqual([]);
    expect(mode?.rule).toBeNull();
    expect(ruleText('not json')).toBeNull();
  });

  it('sends the picked scope, and nothing the card did not offer', () => {
    const { always } = optionGroups(request);
    const [rule, mode] = always;
    if (!rule || !mode) throw new Error('missing option');
    expect(answerFor(rule, null, '', 'localSettings')).toEqual({
      optionId: 'always-0',
      formValues: null,
      message: null,
      destination: 'localSettings',
      interrupt: false,
    });
    // The CLI's own suggestion needs no destination.
    expect(answerFor(rule, null, '', 'session').destination).toBeNull();
    expect(answerFor(rule, null, '').destination).toBeNull();
    // A scope not offered for this option is never sent.
    expect(answerFor(rule, null, '', 'cliArg').destination).toBeNull();
    expect(answerFor(mode, null, '', 'userSettings').destination).toBeNull();
  });
});
