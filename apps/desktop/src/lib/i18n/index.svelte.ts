// A small typed i18n layer: plain dictionaries, {name} placeholders filled by string
// replacement (no eval, no HTML). The UI ships in English only for now; the plumbing stays so
// another language is one more dictionary with the same keys.
// `i18n.t` is reactive: reading it in a template or $derived re-runs when the locale changes.

import { useWords } from '@monolith/design-system/words';
import { isMac } from '$lib/platform';
import { en, type Dictionary, type MessageKey } from './en';
import { MAC_WORDS } from './mac';

export type { MessageKey } from './en';
export type Locale = 'en';
export type Params = Readonly<Record<string, string | number>>;

export const LOCALES: readonly Locale[] = ['en'];
export const DICTIONARIES: Readonly<Record<Locale, Dictionary>> = { en };

/** Fills {name} placeholders; unknown placeholders stay as written. */
export function format(template: string, params?: Params): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : match,
  );
}

/** On macOS the words that differ there (./mac.ts) come first. */
export function translate(locale: Locale, key: MessageKey, params?: Params): string {
  const mac = locale === 'en' && isMac() ? MAC_WORDS[key] : undefined;
  return format(mac ?? DICTIONARIES[locale][key] ?? en[key], params);
}

/** Placeholder names used by a template, sorted (for the dictionary tests). */
export function placeholders(template: string): string[] {
  return [...template.matchAll(/\{(\w+)\}/g)].map((m) => m[1] ?? '').sort();
}

class I18n {
  locale = $state<Locale>('en');

  t = (key: MessageKey, params?: Params): string => translate(this.locale, key, params);
}

export const i18n = new I18n();

// The kit's own words (@monolith/design-system/words) are this dictionary's too: through `i18n` they
// follow the language and the macOS words as every other string does.
useWords({ t: (key, params) => i18n.t(key, params), locale: () => i18n.locale });
