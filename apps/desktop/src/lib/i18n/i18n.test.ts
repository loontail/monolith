import { afterEach, describe, expect, it } from 'vitest';
import { useOs } from '$lib/platform';
import { en } from './en';
import { DICTIONARIES, LOCALES, format, i18n, placeholders, translate } from './index.svelte';
import { MAC_WORDS } from './mac';

describe('dictionaries', () => {
  const reference = Object.keys(en).sort();

  it('ships English only (docs/design/ui-v2.md R12)', () => {
    expect(LOCALES).toEqual(['en']);
    expect(Object.keys(DICTIONARIES)).toEqual(['en']);
  });

  it.each(LOCALES)('%s has exactly the reference keys', (locale) => {
    expect(Object.keys(DICTIONARIES[locale]).sort()).toEqual(reference);
  });

  it.each(LOCALES)('%s uses the reference placeholders', (locale) => {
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

  it('never carries markup (strings are rendered as text)', () => {
    for (const locale of LOCALES) {
      for (const [key, value] of Object.entries(DICTIONARIES[locale])) {
        expect(/<[a-z/]/i.test(value), `${locale}:${key}`).toBe(false);
      }
    }
  });
});

describe('the words of macOS', () => {
  afterEach(() => useOs(null));

  it('replace keys of the reference with its placeholders, trimmed and without markup', () => {
    for (const [key, value] of Object.entries(MAC_WORDS)) {
      expect(Object.hasOwn(en, key), key).toBe(true);
      expect(placeholders(value), key).toEqual(placeholders(en[key as keyof typeof en]));
      expect(value.trim(), key).toBe(value);
      expect(/<[a-z/]/i.test(value), key).toBe(false);
      expect(value, key).not.toMatch(/Windows|Explorer|Recycle Bin|\btray\b/);
    }
  });

  it('name the menu bar wherever Windows has the tray', () => {
    const tray = Object.keys(en).filter((key) => /\btray\b/i.test(en[key as keyof typeof en]));
    expect(tray.length).toBeGreaterThan(0);
    for (const key of tray) expect(MAC_WORDS[key as keyof typeof en], key).toMatch(/menu bar/);
  });

  it('are read on macOS only', () => {
    expect(translate('en', 'files.reveal')).toBe('Show in Explorer');
    useOs('macos');
    expect(translate('en', 'files.reveal')).toBe('Show in Finder');
    expect(translate('en', 'files.archive.replaced', { n: 3 })).toBe(
      '3 replaced: the old copies are in the Trash.',
    );
    // Keys without macOS words read as everywhere.
    expect(translate('en', 'files.archive.open')).toBe(en['files.archive.open']);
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

  it('translates through the shared instance', () => {
    expect(translate('en', 'app.brand')).toBe('Monolith');
    expect(i18n.locale).toBe('en');
    expect(i18n.t('app.brand')).toBe('Monolith');
  });
});
