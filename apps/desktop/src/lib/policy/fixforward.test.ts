// The W1 fix-forward under managed policy (roadmap W2-12, docs/design/policy.md): Auto is
// disabled with its reason under `disableAutoMode`, cards leave out the options that save
// rules under `allowManagedPermissionRulesOnly`, and a version block is its own refusal.

import { describe, expect, it } from 'vitest';
import { optionGroups, savesRules } from '$lib/cards/model';
import type { InteractionOption } from '$lib/runtime/types';
import { refusalOf } from '$lib/sessions/state';
import { modeOff } from './model';

describe('the mode menu under disableAutoMode', () => {
  it('turns Auto off with the policy reason first', () => {
    expect(modeOff('auto', { autoPolicy: true, autoSupported: true })).toBe('policy');
    expect(modeOff('auto', { autoPolicy: true, autoSupported: false })).toBe('policy');
    expect(modeOff('auto', { autoPolicy: false, autoSupported: false })).toBe('model');
    expect(modeOff('auto', { autoPolicy: false, autoSupported: true })).toBeNull();
    expect(modeOff('plan', { autoPolicy: true, autoSupported: false })).toBeNull();
  });
});

describe('remember options under allowManagedPermissionRulesOnly', () => {
  const rule = JSON.stringify({
    type: 'addRules',
    behavior: 'allow',
    destination: 'localSettings',
    rules: [],
  });
  const setMode = JSON.stringify({ type: 'setMode', mode: 'acceptEdits', destination: 'session' });
  const opt = (
    id: string,
    kind: InteractionOption['kind'],
    detail: string | null = null,
  ): InteractionOption => ({
    id,
    label: id,
    kind,
    scope: kind === 'allowOnce' || kind === 'deny' ? null : 'localSettings',
    detail,
    scopes: [],
  });
  const saves = opt('always-0', 'allowAlways', rule);
  const switches = opt('always-1', 'allowSession', setMode);
  const request = {
    options: [opt('allow-once', 'allowOnce'), saves, switches, opt('deny', 'deny')],
    form: null,
  };

  it('leaves out only the options that save rules', () => {
    expect(savesRules(saves)).toBe(true);
    expect(savesRules(switches)).toBe(false);
    expect(savesRules(opt('x', 'allowAlways', 'not json'))).toBe(false);
    const all = optionGroups(request);
    expect(all.always.map((v) => v.option.id)).toEqual(['always-0', 'always-1']);
    expect(all.hidden).toBe(0);
    const off = optionGroups(request, { rulesOff: true });
    expect(off.always.map((v) => v.option.id)).toEqual(['always-1']);
    expect(off.main.map((v) => v.option.id)).toEqual(['allow-once', 'deny']);
    expect(off.hidden).toBe(1);
  });
});

describe('a managed version block', () => {
  it('is refused with the policy reason and no other action', () => {
    const r = refusalOf({ kind: 'refused', code: 'policyVersionBlocked', message: 'requiredMaximumVersion' });
    expect(r).toMatchObject({ kind: 'policy', title: 'policy.refusal.title', action: null });
  });
});
