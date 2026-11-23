// The model catalog the CLI reports (`initialize.models`, chat-structured.md 2
// `modelsChanged`) and what follows from it for the composer: the model's name, its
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
  return { effort, ultracode: typeof e.ultracode === 'boolean' ? e.ultracode : null };
}

/** The catalog row of the account's default model (`value: "default"`). */
export function defaultModel(catalog: readonly ModelInfo[]): ModelInfo | null {
  return catalog.find((m) => m.value === 'default') ?? null;
}

/**
 * The catalog row for a chat's model: its chosen value (null = the default row), else the
 * row whose id the running CLI reported.
 */
export function findModel(
  catalog: readonly ModelInfo[],
  model: string | null,
  reported: string | null = null,
): ModelInfo | null {
  if (model !== null) {
    const exact = catalog.find((m) => m.value === model || m.resolvedModel === model);
    if (exact) return exact;
    const lower = model.toLowerCase();
    return catalog.find((m) => m.value.toLowerCase() === lower) ?? null;
  }
  return (
    defaultModel(catalog) ??
    (reported ? (catalog.find((m) => m.resolvedModel === reported || m.value === reported) ?? null) : null)
  );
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
 * in ids (`-20250514`) are not versions (CU-14).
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
export type UltracodeBlock = 'unknownModel' | 'model' | 'workflows';

/**
 * Ultracode needs a model that takes `xhigh` and the Workflow tool (workflows on). The
 * tools are known once the CLI's init event came (`null` before: not checked yet).
 */
export function ultracodeBlock(
  info: ModelInfo | null,
  tools: readonly string[] | null,
): UltracodeBlock | null {
  if (!info) return 'unknownModel';
  if (!effortLevels(info).includes('xhigh')) return 'model';
  if (tools !== null && tools.length > 0 && !tools.includes('Workflow')) return 'workflows';
  return null;
}

/** Auto mode needs a model that supports it (`supportsAutoMode`). */
export function autoAvailable(info: ModelInfo | null): boolean {
  return info?.supportsAutoMode === true;
}

/**
 * The CLI's own description says the model may bill usage credits (Fable in `-p` bills
 * them without asking): the menu adds a one-line note. Never an action that buys credits.
 */
export function mentionsCredits(info: ModelInfo | null): boolean {
  return !!info?.description && /usage credit|\bcredits?\b/iu.test(info.description);
}
