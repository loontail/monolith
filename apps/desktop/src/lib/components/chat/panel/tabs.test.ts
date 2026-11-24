import { describe, expect, it } from 'vitest';
import { en } from '$lib/i18n/en';
import { PANEL_TABS, panelTabOf } from '$lib/stores/ui.svelte';
import { PANEL_TAB_VIEWS } from './tabs';

describe('chat panel tab registry (W2-00b)', () => {
  it('lists the tabs in order, each with a label and a view', () => {
    expect(PANEL_TABS.map((tab) => tab.id)).toEqual([
      'activity',
      'changes',
      'todos',
      'usage',
      'extensions',
      // W3-07: the chat's rules, read-only.
      'permissions',
      'plan',
      'folders',
    ]);
    expect(Object.keys(PANEL_TAB_VIEWS).sort()).toEqual(PANEL_TABS.map((tab) => tab.id).sort());
    for (const tab of PANEL_TABS) {
      expect(en[tab.label], tab.id).toBeTypeOf('string');
      expect(PANEL_TAB_VIEWS[tab.id], tab.id).toBeTypeOf('function');
    }
  });

  it('knows only registered tab names', () => {
    expect(panelTabOf('usage')).toBe('usage');
    expect(panelTabOf('plan')).toBe('plan');
    expect(panelTabOf('activity')).toBe('activity');
    expect(panelTabOf('permissions')).toBe('permissions');
    expect(panelTabOf('review')).toBeNull();
    expect(panelTabOf('toString')).toBeNull();
  });
});
