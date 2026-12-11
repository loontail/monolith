// Every string of the accounts', Settings', the Files panel's and the browser's dictionaries is shown
// somewhere, and so is every string of the chat's menu and dialogs, of the path menu and the viewers,
// of Tools, Permissions and the source words of what a chat loaded, of the Agents panel and of Git: a string
// nothing uses is a feature that went, or one that never came.
import { describe, expect, it } from 'vitest';
import { accounts } from './en/accounts';
import { agents } from './en/agents';
import { browser } from './en/browser';
import { documents } from './en/documents';
import { extensions } from './en/extensions';
import { files } from './en/files';
import { git } from './en/git';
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

describe('the dictionaries of accounts, Settings, the Files panel, the browser, the chat menu, the path menu and Git', () => {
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
    ['agents', agents.strings],
    ['git', git.strings],
  ] as const)('%s: every key is used', (_area, strings) => {
    const unused = Object.keys(strings).filter((key) => !SOURCES.includes(`'${key}'`) && !built(key));
    expect(unused).toEqual([]);
  });
});
