import { describe, expect, it } from 'vitest';
import type { ModelInfo } from '$lib/runtime/types';
import { START_MODES } from '$lib/stores/settings.svelte';
import { startMode, startModeOff } from './startMode';

const model = (supportsAutoMode: boolean) =>
  ({ value: 'm', displayName: 'M', supportsAutoMode }) as unknown as ModelInfo;
const free = { policyOff: false, model: null };

describe('the mode a new chat starts in', () => {
  it('is the one of Settings, General, until the draft has its own', () => {
    for (const setting of START_MODES) expect(startMode(null, setting, free)).toBe(setting);
    for (const pick of START_MODES)
      for (const setting of START_MODES) expect(startMode(pick, setting, free)).toBe(pick);
  });

  it('is Ask first where Auto is not to be had, from the setting and from a pick', () => {
    for (const [pick, setting] of [
      [null, 'auto'],
      ['auto', 'plan'],
    ] as const) {
      expect(startMode(pick, setting, { policyOff: true, model: model(true) })).toBe('default');
      expect(startMode(pick, setting, { policyOff: false, model: model(false) })).toBe('default');
      expect(startMode(pick, setting, { policyOff: false, model: model(true) })).toBe('auto');
      // Before any chat the models are not known: the CLI decides.
      expect(startMode(pick, setting, free)).toBe('auto');
    }
  });

  it('is never bypass', () => {
    expect(startMode('bypassPermissions', 'plan', free)).toBe('plan');
  });

  it('leaves the other modes alone', () => {
    for (const mode of ['default', 'acceptEdits', 'plan'] as const)
      expect(startMode(null, mode, { policyOff: true, model: model(false) })).toBe(mode);
  });

  it('says why it asks first where Auto was wanted, and nothing otherwise', () => {
    expect(startModeOff(null, 'auto', { policyOff: true, model: model(false) })).toBe('policy');
    expect(startModeOff('auto', 'plan', { policyOff: false, model: model(false) })).toBe('model');
    expect(startModeOff(null, 'auto', { policyOff: false, model: model(true) })).toBeNull();
    expect(startModeOff(null, 'auto', free)).toBeNull();
    // The draft picked another mode: the setting's Auto is no reason.
    expect(startModeOff('plan', 'auto', { policyOff: true, model: model(false) })).toBeNull();
  });
});
