import { describe, expect, it } from 'vitest';
import { en } from '$lib/i18n/en';
import { SETTINGS_SECTIONS, UiStore } from '$lib/stores/ui.svelte';
import { SETTINGS_SECTION_VIEWS } from './sections';

describe('settings section registry (W2-00b)', () => {
  it('lists the sections in order, each with a label and a view', () => {
    expect(SETTINGS_SECTIONS.map((s) => s.id)).toEqual([
      'general',
      'chats',
      // W3-11: Windows notifications and the taskbar count.
      'notifications',
      'accounts',
      'projects',
      'terminal',
      'browser',
      'commandLine',
      'languageServers',
      // W3-07: read-only rules of a running chat.
      'permissions',
      'about',
    ]);
    expect(Object.keys(SETTINGS_SECTION_VIEWS).sort()).toEqual(SETTINGS_SECTIONS.map((s) => s.id).sort());
    for (const section of SETTINGS_SECTIONS) {
      const view = SETTINGS_SECTION_VIEWS[section.id];
      expect(en[section.label], section.id).toBeTypeOf('string');
      expect(view.component, section.id).toBeTypeOf('function');
      expect(view.icon, section.id).toBeTypeOf('function');
      if (view.heading) {
        expect(en[view.heading.title], section.id).toBeTypeOf('string');
        if (view.heading.body) expect(en[view.heading.body], section.id).toBeTypeOf('string');
      }
    }
    // About draws its own heading.
    expect(SETTINGS_SECTION_VIEWS.about.heading).toBeUndefined();
  });

  it('opens Settings at a registered section', () => {
    const ui = new UiStore();
    ui.openSettings('commandLine');
    expect(ui.settings).toEqual({ open: true, section: 'commandLine', focus: null });
  });
});
