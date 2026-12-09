// The model catalog the CLI reports (`initialize.models`, `modelsChanged`)
// and what follows from it for the composer: the model's name, its
// effort levels, whether Auto mode and Ultracode are available. Nothing here is a fixed
// model list: an empty catalog offers only the account's default and the chat's model.

import type { Value } from '$lib/ipc/client';
import { EFFORTS, type EffectiveSettings, type Effort, type ModelInfo } from '$lib/runtime/types';

type Obj = Record<string, Value>;
const obj = (v: Value | undefined): Obj | null =>
  v !== null && v !== undefined && typeof v === 'object' && !Array.isArray(v) ? v : null;
const str = (v: Value | undefined): string | null => (typeof v === 'string' && v !== '' ? v : null);

export function isEffort(v: unknown): v is Effort {
  return typeof v === 'string' && (EFFORTS as readonly string[]).includes(v);
}

/** One catalog row read tolerantly; null without a usable `value`. */
export function modelInfoOf(raw: Value | undefined): ModelInfo | null {
  const m = obj(raw);
  const value = str(m?.value);
  if (!m || !value) return null;
  const levels = Array.isArray(m.supportedEffortLevels) ? m.supportedEffortLevels : [];
  return {
    value,
    resolvedModel: str(m.resolvedModel),
    displayName: str(m.displayName),
    description: str(m.description),
    supportsEffort: m.supportsEffort === true,
    supportedEffortLevels: EFFORTS.filter((e) => levels.includes(e)),
    supportsAdaptiveThinking: m.supportsAdaptiveThinking === true,
    supportsFastMode: m.supportsFastMode === true,
    supportsAutoMode: m.supportsAutoMode === true,
  };
}

export function modelsOf(raw: Value | undefined): ModelInfo[] {
  return (Array.isArray(raw) ? raw : []).flatMap((r) => {
    const m = modelInfoOf(r);
    return m ? [m] : [];
  });
}

/** What the CLI reports it applies (`get_settings` `applied`), read tolerantly. */
export function effectiveOf(raw: Value | undefined): EffectiveSettings | null {
  const e = obj(raw);
  if (!e) return null;
  const effort = isEffort(e.effort) || e.effort === 'ultracode' ? (e.effort as Effort | 'ultracode') : null;
  const flag = (v: Value | undefined) => (typeof v === 'boolean' ? v : null);
  const available = flag(e.ultracodeAvailable);
  return {
    effort,
    ultracode: flag(e.ultracode),
    ...(available !== null ? { ultracodeAvailable: available } : {}),
  };
}

/** The catalog row of the account's default model (`value: "default"`). */
export function defaultModel(catalog: readonly ModelInfo[]): ModelInfo | null {
  return catalog.find((m) => m.value === 'default') ?? null;
}

/**
 * The catalog row for a chat's model: its chosen value (null = the default row), else the
 * row whose id the running CLI reported. An exact `value` wins over a `resolvedModel` match:
 * the default row resolves to the same id as its model's own row, and a chosen
 * id names that model, not "Default".
 */
export function findModel(
  catalog: readonly ModelInfo[],
  model: string | null,
  reported: string | null = null,
): ModelInfo | null {
  if (model !== null) return rowOf(catalog, model);
  return defaultModel(catalog) ?? (reported ? rowOf(catalog, reported) : null);
}

/** The row of a value or id: by value, then by value ignoring case, then by resolved id. */
function rowOf(catalog: readonly ModelInfo[], model: string): ModelInfo | null {
  const lower = model.toLowerCase();
  return (
    catalog.find((m) => m.value === model) ??
    catalog.find((m) => m.value.toLowerCase() === lower) ??
    catalog.find((m) => m.value !== 'default' && m.resolvedModel === model) ??
    catalog.find((m) => m.resolvedModel === model) ??
    null
  );
}

/**
 * Whether an account's catalog offers a model (a new chat's account is checked against
 * the draft's model). The default (null) always is; an empty catalog (no chat of the
 * account ran yet) is not known to refuse anything.
 */
export function modelOffered(catalog: readonly ModelInfo[], model: string | null): boolean {
  return model === null || catalog.length === 0 || findModel(catalog, model) !== null;
}

/**
 * Whether plan mode plans with another model than this one (2.1.331 plans a Haiku
 * chat with Sonnet, then builds with Haiku; the turn's `modelUsage` has both).
 */
export function plansOnSonnet(info: ModelInfo | null, running: string | null = null): boolean {
  const id = info ? (info.resolvedModel ?? info.value) : running;
  return /(?:^|-)haiku(?:-|$)/iu.test(id ?? '');
}

/** The row the model menu checks: exactly one, the chosen model's (null: the default row). */
export function isChosen(catalog: readonly ModelInfo[], row: ModelInfo, model: string | null): boolean {
  const chosen = findModel(catalog, model);
  return chosen !== null && chosen.value === row.value;
}

const FAMILY: Readonly<Record<string, string>> = {
  opus: 'Opus',
  sonnet: 'Sonnet',
  haiku: 'Haiku',
  fable: 'Fable',
  mythos: 'Mythos',
};

/**
 * A model id or alias as people say it: "Opus 4.5", "Sonnet 3.5", "Fable 5.2", "Opus plan",
 * "Opus 5.5 (1M)"; the input itself when it is not a known form; null for no model. Dates
 * in ids (`-20250514`) are not versions.
 */
export function modelName(model: string | null): string | null {
  if (!model) return null;
  const raw = model.trim();
  const oneM = /\[1m\]$/iu.test(raw);
  const base = raw.replace(/\[1m\]$/iu, '').toLowerCase();
  const suffix = oneM ? ' (1M)' : '';
  if (base === 'opusplan') return 'Opus plan';
  if (base === 'best') return 'Best';
  const families = Object.keys(FAMILY).join('|');
  const forms = [
    // claude-opus-4-5-20251101, opus-4, fable
    new RegExp(`(?:^|[-.])(${families})(?:-(\\d{1,2})(?:-(\\d{1,2}))?)?(?!\\d)`, 'u'),
    // claude-3-5-sonnet-20241022
    new RegExp(`(?:^|[-.])(\\d{1,2})(?:-(\\d{1,2}))?-(${families})(?!\\d)`, 'u'),
  ];
  // The older "claude-3-5-sonnet" form first: in it the family follows the version.
  const older = forms[1]?.exec(base);
  if (older) return version(older[3], older[1], older[2]) + suffix;
  const newer = forms[0]?.exec(base);
  if (newer) return version(newer[1], newer[2], newer[3]) + suffix;
  if (base === '' || base === 'default') return null;
  return raw;
}

function version(family: string | undefined, major: string | undefined, minor: string | undefined): string {
  const name = FAMILY[family ?? ''] ?? family ?? '';
  if (!major) return name;
  return minor ? `${name} ${major}.${minor}` : `${name} ${major}`;
}

/** The name a catalog row shows: its display name, else its value read as a model name. */
export function modelTitle(info: ModelInfo): string {
  return info.displayName ?? modelName(info.resolvedModel) ?? modelName(info.value) ?? info.value;
}

/** A row's family (its name and what follows its version: "opus", "opus|(1m)") and its version. */
function generationOf(info: ModelInfo): { family: string; version: number[] } | null {
  for (const name of [info.displayName, modelName(info.resolvedModel), modelName(info.value)]) {
    const parts = name ? /^(\p{L}[\p{L} ]*?)\s+(\d+(?:\.\d+)*)(.*)$/u.exec(name.trim()) : null;
    if (!parts) continue;
    const [, family = '', version = '', rest = ''] = parts;
    const after = rest.trim().toLowerCase();
    return {
      family: after ? `${family.toLowerCase()}|${after}` : family.toLowerCase(),
      version: version.split('.').map(Number),
    };
  }
  return null;
}

/** How two versions stand: below 0 when `a` is older. */
function compareVersions(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const step = (a[i] ?? 0) - (b[i] ?? 0);
    if (step !== 0) return step;
  }
  return 0;
}

/**
 * The model menu's rows in two, each in the catalog's order: the newest of each family (Opus 5.5
 * over Opus 4.8; "Opus 5.5 (1M)" is a family of its own) and the older versions. A row whose name
 * says no family and version counts as newest: nothing is known to replace it. Of two rows of one
 * version (an alias and its id) the first is the newest.
 */
export function modelGenerations(rows: readonly ModelInfo[]): { latest: ModelInfo[]; older: ModelInfo[] } {
  const known = rows.map((row) => ({ row, of: generationOf(row) }));
  const newest = new Map<string, { row: ModelInfo; version: number[] }>();
  for (const { row, of } of known) {
    if (!of) continue;
    const best = newest.get(of.family);
    if (!best || compareVersions(of.version, best.version) > 0)
      newest.set(of.family, { row, version: of.version });
  }
  const latest: ModelInfo[] = [];
  const older: ModelInfo[] = [];
  for (const { row, of } of known) (!of || newest.get(of.family)?.row === row ? latest : older).push(row);
  return { latest, older };
}

/**
 * The model a running CLI reports (an id or an alias), as people say it: its catalog row's
 * name when a row other than the default lists it, else the id read as a model name.
 */
export function reportedLabel(catalog: readonly ModelInfo[], reported: string): string {
  const row = rowOf(catalog, reported);
  if (row && row.value !== 'default') return modelTitle(row);
  return modelName(reported) ?? reported;
}

/**
 * What the model chip says: the chosen row's name; for the account's default the model it
 * resolves to (what the CLI reported, else the catalog's resolved id); else the chosen or
 * reported id as a model name. Null: nothing is known (the caller says "Default model").
 */
export function modelLabel(
  catalog: readonly ModelInfo[],
  model: string | null,
  reported: string | null,
): string | null {
  const info = findModel(catalog, model, reported);
  if (model === null) {
    const resolved = modelName(reported) ?? modelName(info?.resolvedModel ?? null);
    if (resolved && resolved !== 'default') return resolved;
    return info ? modelTitle(info) : null;
  }
  if (info) return modelTitle(info);
  return modelName(model);
}

/** The effort levels a model takes; none when the catalog does not know the model. */
export function effortLevels(info: ModelInfo | null): Effort[] {
  if (!info || !info.supportsEffort) return [];
  return info.supportedEffortLevels;
}

/** Why Ultracode is not available, or null when it is. */
export type UltracodeBlock = 'unknownModel' | 'model' | 'workflows' | 'unavailable';

/**
 * Ultracode needs a model that takes `xhigh` and the Workflow tool (workflows on). The
 * tools are known once the CLI's init event came (`null` before: not checked yet). What the
 * running CLI says about its model (`applied.ultracodeAvailable`) decides when it is known.
 */
export function ultracodeBlock(
  info: ModelInfo | null,
  tools: readonly string[] | null,
  available: boolean | null = null,
): UltracodeBlock | null {
  if (available === false) return 'unavailable';
  if (available === true) return null;
  if (!info) return 'unknownModel';
  if (!effortLevels(info).includes('xhigh')) return 'model';
  if (tools !== null && tools.length > 0 && !tools.includes('Workflow')) return 'workflows';
  return null;
}

/** Auto mode needs a model that supports it (`supportsAutoMode`). */
export function autoAvailable(info: ModelInfo | null): boolean {
  return info?.supportsAutoMode === true;
}

// ---------------------------------------------------------------------------------------
// Fable: in `-p` Claude Code bills a Fable
// request that needs usage credits without asking. Monolith notes it in the menu and asks
// once per chat and per home draft. Both are keyed on the `fable` alias and the ids the
// catalog lists for it, never on the description's wording. Monolith never offers an action
// that buys or turns on usage credits.

/** The alias (and its 1M variant) the CLI takes for Fable. */
const FABLE_ALIAS = /^fable(?:\[1m\])?$/iu;
/** A Fable model id (`claude-fable-5-2`, `fable-5-2[1m]`). */
const FABLE_ID = /(?:^|[-.])fable(?:[-.[]|$)/iu;

/** The values and resolved ids the catalog lists for the `fable` alias. */
export function fableIds(catalog: readonly ModelInfo[]): string[] {
  const rows = catalog.filter((m) => FABLE_ALIAS.test(m.value));
  return [...rows.map((m) => m.value), ...rows.flatMap((m) => (m.resolvedModel ? [m.resolvedModel] : []))];
}

/**
 * The chosen model is Fable: the `fable` alias, an id the catalog lists for it, a row whose
 * value is the alias, or a Fable id. Null (the account's default) is Fable when the
 * catalog's default row resolves to it.
 */
export function isFable(catalog: readonly ModelInfo[], model: string | null): boolean {
  if (model === null) {
    const resolved = defaultModel(catalog)?.resolvedModel ?? null;
    return resolved !== null && isFable(catalog, resolved);
  }
  const id = model.trim();
  if (id === '' || id.toLowerCase() === 'default') return false;
  if (FABLE_ALIAS.test(id) || FABLE_ID.test(id)) return true;
  const lower = id.toLowerCase();
  if (fableIds(catalog).some((x) => x.toLowerCase() === lower)) return true;
  const row = rowOf(catalog, id);
  return row !== null && row.value !== 'default' && FABLE_ALIAS.test(row.value);
}

/** The menu's "may use usage credits" note: the Fable rows, keyed like `isFable`. */
export function billsCredits(catalog: readonly ModelInfo[], row: ModelInfo): boolean {
  return row.value !== 'default' && isFable(catalog, row.value);
}
