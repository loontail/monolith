// Every string of the accounts', Settings', the Files panel's and the browser's dictionaries is shown
// somewhere (accounts-settings.md 5.5), and so is every string of the chat's menu and dialogs
// (chat.md 2.3, 2.15), of the path menu and the viewers (chat.md 2.8), and of Tools, Permissions
// and the source words of what a chat loaded (context-tools.md 5): a string nothing uses is a
// feature that went, or one that never came.
import { describe, expect, it } from 'vitest';
import { accounts } from './en/accounts';
import { browser } from './en/browser';
import { documents } from './en/documents';
import { extensions } from './en/extensions';
import { files } from './en/files';
import { lifecycle } from './en/lifecycle';
import { permissions } from './en/permissions';
import { policy } from './en/policy';
import { previews } from './en/previews';
import { settings } from './en/settings';
import { tools } from './en/tools';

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

describe('the dictionaries of accounts, Settings, the Files panel, the browser, the chat menu and the path menu', () => {
  it.each([
    ['accounts', accounts.strings],
    ['settings', settings.strings],
    ['policy', policy.strings],
    ['files', files.strings],
    ['browser', browser.strings],
    ['lifecycle', lifecycle.strings],
    ['previews', previews.strings],
    ['documents', documents.strings],
    ['tools', tools.strings],
    ['permissions', permissions.strings],
    ['extensions', extensions.strings],
  ] as const)('%s: every key is used', (_area, strings) => {
    const unused = Object.keys(strings).filter((key) => !SOURCES.includes(`'${key}'`) && !built(key));
    expect(unused).toEqual([]);
  });
});
