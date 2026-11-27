import { beforeAll, describe, expect, it } from 'vitest';
import { en } from '$lib/i18n/en';
import { SETTINGS_SECTIONS, isSection, type SettingsSection } from '$lib/settings/sections';
import { entryOf, SETTINGS, SETTINGS_ICONS } from './sections';

describe('the sections of Settings', () => {
  it('are the drawn ones, in their order', () => {
    expect(SETTINGS_SECTIONS).toEqual([
      'general',
      'appearance',
      'keyboard',
      'aiAccounts',
      'gitProfiles',
      'browserProfiles',
      'projects',
      'tools',
      'permissions',
      'editor',
      'browser',
      'about',
    ]);
    for (const id of SETTINGS_SECTIONS) {
      expect(isSection(id)).toBe(true);
      expect(SETTINGS_ICONS[id], id).toBeTypeOf('function');
    }
    for (const old of [
      'accounts',
      'chats',
      'notifications',
      'terminal',
      'commandLine',
      'languageServers',
      null,
    ])
      expect(isSection(old)).toBe(false);
  });

  it('are listed once they have a page, in four groups, each with a name and an icon', () => {
    expect(SETTINGS.map((s) => s.id)).toEqual(SETTINGS_SECTIONS);
    expect(SETTINGS.map((s) => s.group)).toEqual([0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3]);
    expect(SETTINGS.map((s) => en[s.label])).toEqual([
      'General',
      'Appearance',
      'Keyboard',
      'AI accounts',
      'Git profiles',
      'Browser profiles',
      'Projects',
      'Tools',
      'Permissions',
      'Editor and terminal',
      'Browser',
      'About',
    ]);
    for (const entry of SETTINGS) expect(entry.icon, entry.id).toBe(SETTINGS_ICONS[entry.id]);
  });

  // One test a page: each import has its own time, so a busy machine's cold transform of one
  // page's graph does not spend the others' (the import of all ten in one test timed out under load).
  // The stores every page reads are a graph of their own, the largest: they are transformed first,
  // with the time a busy machine takes for them (the first page alone ran out of its 30 s in a full
  // run with other slots at work).
  beforeAll(async () => {
    await import('$lib/stores');
  }, 120_000);

  it.each(SETTINGS.map((entry) => [entry.id, entry] as const))(
    'load the page of %s',
    async (_id, entry) => {
      expect((await entry.view()).default).toBeTypeOf('function');
    },
    30_000,
  );

  it('show the first one in place of one that is not listed', () => {
    expect(entryOf('about').id).toBe('about');
    expect(entryOf('gitProfiles').id).toBe('gitProfiles');
    expect(entryOf('nowhere' as SettingsSection).id).toBe('general');
  });
});
