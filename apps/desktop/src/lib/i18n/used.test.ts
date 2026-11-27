// Every string of the accounts', Settings', the Files panel's and the browser's dictionaries is shown
// somewhere (accounts-settings.md 5.5): a string nothing uses is a feature that went, or one that
// never came.
import { describe, expect, it } from 'vitest';
import { accounts } from './en/accounts';
import { browser } from './en/browser';
import { files } from './en/files';
import { policy } from './en/policy';
import { settings } from './en/settings';

/** The UI's sources, tests and dictionaries aside. */
const SOURCES = Object.values(
  import.meta.glob<string>(['/src/lib/**/*.{ts,svelte}', '!/src/lib/**/*.test.ts', '!/src/lib/i18n/en/**'], {
    query: '?raw',
    import: 'default',
    eager: true,
  }),
).join('\n');

/** Keys a source builds from a prefix (`settings.nav.${id}`) count as used by it. */
const built = (key: string): boolean => {
  const prefix = key.slice(0, key.lastIndexOf('.') + 1);
  return SOURCES.includes(`'${prefix}\${`) || SOURCES.includes(`\`${prefix}\${`);
};

describe('the dictionaries of accounts, Settings, the Files panel and the browser', () => {
  it.each([
    ['accounts', accounts.strings],
    ['settings', settings.strings],
    ['policy', policy.strings],
    ['files', files.strings],
    ['browser', browser.strings],
  ] as const)('%s: every key is used', (_area, strings) => {
    const unused = Object.keys(strings).filter((key) => !SOURCES.includes(`'${key}'`) && !built(key));
    expect(unused).toEqual([]);
  });
});
