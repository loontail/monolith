import { describe, expect, it } from 'vitest';
import type { ModelInfo } from '$lib/runtime/types';
import { modeName } from './composer';
import {
  autoAvailable,
  billsCredits,
  effectiveOf,
  effortLevels,
  fableIds,
  findModel,
  isChosen,
  isFable,
  modelLabel,
  modelGenerations,
  modelName,
  modelsOf,
  modelTitle,
  plansOnSonnet,
  reportedLabel,
  ultracodeBlock,
} from './models';

const row = (value: string, extra: Partial<ModelInfo> = {}): ModelInfo => ({
  value,
  resolvedModel: null,
  displayName: null,
  description: null,
  supportsEffort: true,
  supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
  supportsAdaptiveThinking: true,
  supportsFastMode: false,
  supportsAutoMode: true,
  ...extra,
});

/** A catalog like 2.1.330's `initialize.models`. */
const catalog: ModelInfo[] = [
  row('default', { resolvedModel: 'claude-opus-5-5', displayName: 'Default (recommended)' }),
  row('fable', {
    resolvedModel: 'claude-fable-5-2',
    displayName: 'Fable 5.2',
    description: 'For the hardest tasks · may use usage credits',
  }),
  row('opus', { resolvedModel: 'claude-opus-5-5', displayName: 'Opus 5.5' }),
  row('haiku', {
    resolvedModel: 'claude-haiku-5-5',
    displayName: 'Haiku 5.5',
    supportedEffortLevels: ['low', 'medium', 'high'],
    supportsAutoMode: false,
  }),
];

describe('the model chip from the CLI catalog (no fixed list)', () => {
  it('reads the catalog tolerantly', () => {
    const list = modelsOf([
      { value: 'fable', displayName: 'Fable 5.2', supportedEffortLevels: ['low', 'ultra', 'xhigh'] },
      { displayName: 'no value' },
      'opus',
    ]);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      value: 'fable',
      supportedEffortLevels: ['low', 'xhigh'],
      supportsAutoMode: false,
    });
    expect(modelsOf(null)).toEqual([]);
  });

  it('names the chosen row, and the default by the model it resolves to', () => {
    expect(modelLabel(catalog, 'fable', null)).toBe('Fable 5.2');
    // The account's default: what the CLI reported it runs, else the catalog's id.
    expect(modelLabel(catalog, null, 'claude-opus-5-5')).toBe('Opus 5.5');
    expect(modelLabel(catalog, null, null)).toBe('Opus 5.5');
    // A full id the catalog lists by its resolved model.
    expect(findModel(catalog, 'claude-haiku-5-5')?.value).toBe('haiku');
    expect(modelTitle(catalog[1] as ModelInfo)).toBe('Fable 5.2');
  });

  it('shows the chat’s model when there is no catalog yet', () => {
    expect(modelLabel([], null, 'claude-fable-5-2')).toBe('Fable 5.2');
    expect(modelLabel([], 'sonnet', null)).toBe('Sonnet');
    expect(modelLabel([], null, null)).toBeNull();
  });

  it('notes usage credits on the Fable rows, keyed on the alias and its ids', () => {
    const fable = findModel(catalog, 'fable') as ModelInfo;
    expect(billsCredits(catalog, fable)).toBe(true);
    expect(billsCredits(catalog, findModel(catalog, 'opus') as ModelInfo)).toBe(false);
    // Not keyed on the wording: a Fable row that does not say "credit" still has the note,
    // another row that does say it has none.
    const quiet = [
      row('fable', { resolvedModel: 'claude-fable-5-2', description: 'For the hardest tasks' }),
      row('opus', { description: 'Uses your plan’s credits like any model' }),
    ];
    expect(billsCredits(quiet, quiet[0] as ModelInfo)).toBe(true);
    expect(billsCredits(quiet, quiet[1] as ModelInfo)).toBe(false);
  });

  it('knows Fable by its alias, the ids the catalog lists for it, and Fable ids', () => {
    expect(fableIds(catalog)).toEqual(['fable', 'claude-fable-5-2']);
    for (const m of ['fable', 'FABLE', 'fable[1m]', 'claude-fable-5-2', 'claude-fable-6-0'])
      expect(isFable(catalog, m), m).toBe(true);
    for (const m of ['opus', 'default', 'claude-opus-5-5', 'fabler', 'unfable', ''])
      expect(isFable(catalog, m), m).toBe(false);
    // A catalog that lists Fable under an id of its own.
    const own = [row('fable', { resolvedModel: 'x-model-7' })];
    expect(isFable(own, 'x-model-7')).toBe(true);
    // The account's default is Fable when its row resolves to a Fable id.
    expect(isFable(catalog, null)).toBe(false);
    expect(isFable([row('default', { resolvedModel: 'claude-fable-5-2' })], null)).toBe(true);
  });

  it('prefers an exact value over a resolved id, and checks one row (W2-04 note)', () => {
    // The default row resolves to the same id as the Opus row.
    expect(findModel(catalog, 'claude-opus-5-5')?.value).toBe('opus');
    const ids = [
      row('default', { resolvedModel: 'claude-opus-5-5' }),
      row('claude-opus-5-5', { resolvedModel: 'claude-opus-5-5', displayName: 'Opus 5.5' }),
    ];
    expect(findModel(ids, 'claude-opus-5-5')?.value).toBe('claude-opus-5-5');
    const checked = catalog.filter((m) => isChosen(catalog, m, 'claude-opus-5-5')).map((m) => m.value);
    expect(checked).toEqual(['opus']);
    expect(catalog.filter((m) => isChosen(catalog, m, null)).map((m) => m.value)).toEqual(['default']);
    // What a running CLI reports reads as its model, not "Default (recommended)".
    expect(reportedLabel(catalog, 'claude-opus-5-5')).toBe('Opus 5.5');
    expect(reportedLabel(catalog, 'claude-sonnet-4-20250514')).toBe('Sonnet 4');
  });
});

describe('effort, Ultracode and Auto follow the model', () => {
  it('offers the model’s own levels, none for an unknown model', () => {
    expect(effortLevels(findModel(catalog, 'haiku'))).toEqual(['low', 'medium', 'high']);
    expect(effortLevels(findModel(catalog, 'fable'))).toContain('max');
    expect(effortLevels(null)).toEqual([]);
    expect(effortLevels(row('x', { supportsEffort: false }))).toEqual([]);
  });

  it('allows Ultracode only with xhigh and workflows', () => {
    const fable = findModel(catalog, 'fable');
    expect(ultracodeBlock(fable, null)).toBeNull();
    expect(ultracodeBlock(fable, ['Read', 'Workflow'])).toBeNull();
    expect(ultracodeBlock(fable, ['Read', 'Bash'])).toBe('workflows');
    expect(ultracodeBlock(findModel(catalog, 'haiku'), ['Workflow'])).toBe('model');
    // What the running CLI says about its model decides.
    expect(ultracodeBlock(findModel(catalog, 'opus'), ['Workflow'], false)).toBe('unavailable');
    expect(ultracodeBlock(findModel(catalog, 'haiku'), ['Workflow'], true)).toBeNull();
    expect(ultracodeBlock(null, null, null)).toBe('unknownModel');
    expect(effectiveOf({ effort: null, ultracode: false, ultracodeAvailable: false })).toEqual({
      effort: null,
      ultracode: false,
      ultracodeAvailable: false,
    });
    expect(effectiveOf({ effort: 'high', ultracode: true })).toEqual({ effort: 'high', ultracode: true });
    expect(ultracodeBlock(null, null)).toBe('unknownModel');
  });

  it('allows Auto only where the model supports it', () => {
    expect(autoAvailable(findModel(catalog, null))).toBe(true);
    expect(autoAvailable(findModel(catalog, 'haiku'))).toBe(false);
    expect(autoAvailable(null)).toBe(false);
  });

  it('notes the model plan mode plans with on Haiku', () => {
    expect(plansOnSonnet(findModel(catalog, 'haiku'))).toBe(true);
    expect(plansOnSonnet(findModel(catalog, 'claude-haiku-5-5'))).toBe(true);
    expect(plansOnSonnet(null, 'claude-haiku-5-5')).toBe(true);
    expect(plansOnSonnet(findModel(catalog, 'opus'), 'claude-haiku-5-5')).toBe(false);
    expect(plansOnSonnet(findModel(catalog, 'opus'))).toBe(false);
    expect(plansOnSonnet(null)).toBe(false);
  });

  it('reads what the CLI applies', () => {
    expect(effectiveOf({ effort: 'medium', ultracode: false })).toEqual({
      effort: 'medium',
      ultracode: false,
    });
    expect(effectiveOf({ effort: 'ultracode' })).toEqual({ effort: 'ultracode', ultracode: null });
    expect(effectiveOf({ effort: '--x' })).toEqual({ effort: null, ultracode: null });
    expect(effectiveOf(null)).toBeNull();
  });
});

describe('model and mode names', () => {
  it('reads ids, aliases and dates correctly', () => {
    expect(modelName('claude-opus-4-5-20251101')).toBe('Opus 4.5');
    expect(modelName('claude-opus-4-20250514')).toBe('Opus 4');
    expect(modelName('claude-sonnet-4-20250514')).toBe('Sonnet 4');
    expect(modelName('claude-3-5-sonnet-20241022')).toBe('Sonnet 3.5');
    expect(modelName('claude-fable-5-2')).toBe('Fable 5.2');
    expect(modelName('fable')).toBe('Fable');
    expect(modelName('opusplan')).toBe('Opus plan');
    expect(modelName('opus[1m]')).toBe('Opus (1M)');
    expect(modelName('claude-opus-5-5')).toBe('Opus 5.5');
    expect(modelName('us.anthropic.claude-sonnet-4-5-20250929-v1:0')).toBe('Sonnet 4.5');
    expect(modelName('default')).toBeNull();
    expect(modelName('custom-model')).toBe('custom-model');
  });

  it('names reported modes as reported, never as Manual', () => {
    const t = (key: string) => `[${key}]`;
    expect(modeName('auto', t)).toBe('[mode.auto]');
    expect(modeName('default', t)).toBe('[mode.default]');
    expect(modeName('manual', t)).toBe('[mode.default]');
    expect(modeName('bypassPermissions', t)).toBe('[mode.bypass]');
    expect(modeName('dontAsk', t)).toBe('[mode.dontAsk]');
    expect(modeName('somethingNew', t)).toBe('somethingNew');
  });
});

describe('the newest models first, the older ones apart', () => {
  // As 2.1.331 lists them: the aliases (the newest), then the ids of earlier versions.
  const named = (value: string, displayName: string) => row(value, { displayName });
  const listed = [
    named('opus', 'Opus 5.5'),
    named('fable', 'Fable 5.2'),
    named('sonnet', 'Sonnet 5.5'),
    named('haiku', 'Haiku 5.5'),
    named('claude-fable-5-1', 'Fable 5.1'),
    named('claude-haiku-4-5-20251001', 'Haiku 4.5'),
    named('claude-sonnet-5', 'Sonnet 5'),
    named('claude-opus-4-8', 'Opus 4.8'),
    named('claude-opus-4-10', 'Opus 4.10'),
    named('opus[1m]', 'Opus 5.5 (1M)'),
    named('opusplan', 'Opus plan'),
    row('claude-sonnet-4-6'),
  ];
  const names = (rows: ModelInfo[]) => rows.map(modelTitle);

  it('keeps the newest of each family, a variant of its own and what has no version', () => {
    const { latest, older } = modelGenerations(listed);
    expect(names(latest)).toEqual([
      'Opus 5.5',
      'Fable 5.2',
      'Sonnet 5.5',
      'Haiku 5.5',
      'Opus 5.5 (1M)',
      'Opus plan',
    ]);
    // Versions compare by their numbers (4.10 after 4.8), the names from the id where none is given.
    expect(names(older)).toEqual([
      'Fable 5.1',
      'Haiku 4.5',
      'Sonnet 5',
      'Opus 4.8',
      'Opus 4.10',
      'Sonnet 4.6',
    ]);
  });

  it('puts nothing apart in a catalog of the newest alone, and a second row of one version apart', () => {
    expect(modelGenerations(catalog.slice(1)).older).toEqual([]);
    const twice = [named('opus', 'Opus 5.5'), row('claude-opus-5-5', { resolvedModel: 'claude-opus-5-5' })];
    expect(names(modelGenerations(twice).older)).toEqual(['Opus 5.5']);
  });
});
