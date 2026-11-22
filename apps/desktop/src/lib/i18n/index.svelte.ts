// A small typed i18n layer: plain dictionaries, {name} placeholders filled by string
// replacement (no eval, no HTML). `i18n.t` is reactive: reading it in a template or
// $derived re-runs when the locale changes.

import { en, type Dictionary, type MessageKey } from './en';
import { ru } from './ru';

export type { MessageKey } from './en';
export type Locale = 'en' | 'ru';
export type LanguageSetting = 'system' | Locale;
export type Params = Readonly<Record<string, string | number>>;

export const LOCALES: readonly Locale[] = ['en', 'ru'];
export const DICTIONARIES: Readonly<Record<Locale, Dictionary>> = { en, ru };
/** Each language named in itself, independent of the UI language. */
export const LANGUAGE_NAMES: Readonly<Record<Locale, string>> = { en: 'English', ru: 'Русский' };

/** The UI locale for a setting; "system" follows the OS locale (ru* -> Russian). */
export function resolveLocale(setting: LanguageSetting, osLocale: string | null | undefined): Locale {
  if (setting !== 'system') return setting;
  const tag = (osLocale ?? '').trim().toLowerCase();
  return tag === 'ru' || tag.startsWith('ru-') || tag.startsWith('ru_') ? 'ru' : 'en';
}

/** Fills {name} placeholders; unknown placeholders stay as written. */
export function format(template: string, params?: Params): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : match,
  );
}

export function translate(locale: Locale, key: MessageKey, params?: Params): string {
  return format(DICTIONARIES[locale][key] ?? en[key], params);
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
