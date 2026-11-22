import { describe, expect, it } from 'vitest';
import { en } from './en';
import { ru } from './ru';
import { DICTIONARIES, LOCALES, format, i18n, placeholders, resolveLocale, translate } from './index.svelte';

describe('dictionaries', () => {
  const reference = Object.keys(en).sort();

  it.each(LOCALES)('%s has exactly the English keys', (locale) => {
    expect(Object.keys(DICTIONARIES[locale]).sort()).toEqual(reference);
  });

  it.each(LOCALES)('%s uses the same placeholders as English', (locale) => {
    const dict = DICTIONARIES[locale];
    for (const key of reference as (keyof typeof en)[]) {
      expect(placeholders(dict[key]), key).toEqual(placeholders(en[key]));
    }
  });

  it.each(LOCALES)('%s has no empty or untrimmed strings', (locale) => {
    for (const [key, value] of Object.entries(DICTIONARIES[locale])) {
      expect(value.trim(), key).toBe(value);
      expect(value.length, key).toBeGreaterThan(0);
    }
  });

  it('Russian is actually translated', () => {
    const same = (Object.keys(en) as (keyof typeof en)[]).filter((k) => en[k] === ru[k]);
    // Names, versions and shared technical words may stay identical.
    expect(same.sort()).toEqual(['about.webview', 'app.name']);
  });

  it('never carries markup (strings are rendered as text)', () => {
    for (const locale of LOCALES) {
      for (const [key, value] of Object.entries(DICTIONARIES[locale])) {
        expect(/<[a-z/]/i.test(value), `${locale}:${key}`).toBe(false);
      }
    }
  });
});

describe('resolveLocale', () => {
  it('follows an explicit choice', () => {
    expect(resolveLocale('ru', 'en-US')).toBe('ru');
    expect(resolveLocale('en', 'ru-RU')).toBe('en');
  });

  it('maps the OS locale for "system"', () => {
    expect(resolveLocale('system', 'ru-RU')).toBe('ru');
    expect(resolveLocale('system', 'ru')).toBe('ru');
    expect(resolveLocale('system', 'RU_ru')).toBe('ru');
    expect(resolveLocale('system', 'en-GB')).toBe('en');
    expect(resolveLocale('system', 'uk-UA')).toBe('en');
    expect(resolveLocale('system', 'rust')).toBe('en');
    expect(resolveLocale('system', null)).toBe('en');
    expect(resolveLocale('system', undefined)).toBe('en');
  });
});

describe('format and translate', () => {
  it('fills placeholders and leaves unknown ones', () => {
    expect(format('Hi {name}, {n} new', { name: 'A', n: 3 })).toBe('Hi A, 3 new');
    expect(format('Hi {name}', {})).toBe('Hi {name}');
    expect(format('No params')).toBe('No params');
  });

  it('does not evaluate or resolve inherited names', () => {
    expect(format('{constructor} {toString}', {})).toBe('{constructor} {toString}');
    expect(format('{x}', { x: '{y}', y: 'no' })).toBe('{y}');
  });

  it('translates per locale', () => {
    expect(translate('en', 'status.profiles', { count: 0 })).toBe('Profiles signed in: 0');
    expect(translate('ru', 'status.profiles', { count: 0 })).toBe('Профилей с входом: 0');
  });

  it('the shared instance follows its locale', () => {
    i18n.locale = 'ru';
    expect(i18n.t('sidebar.newSession')).toBe('Новая сессия');
    i18n.locale = 'en';
    expect(i18n.t('sidebar.newSession')).toBe('New session');
  });
});
