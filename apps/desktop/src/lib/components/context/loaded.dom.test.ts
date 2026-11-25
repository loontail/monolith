// Context, Loaded in a DOM (context-tools.md 2.1, 2.7): "Manage tools" opens Settings, Tools on the
// chat's account.

import { afterEach, describe, expect, it } from 'vitest';
import { $, cleanup, click, show } from '$lib/components/ui/dom';
import { ContextReads } from '$lib/context/reads';
import SlotHarness from '$lib/slots/SlotHarness.svelte';
import { ui } from '$lib/stores';
import { LiveSession } from '$lib/stores/sessions.svelte';
import { chat } from '$lib/testing';
import LoadedTab from './LoadedTab.svelte';

const reads = new ContextReads({ files: () => {}, mcp: async () => null, usage: () => {} });

afterEach(async () => {
  ui.closeSettings();
  await cleanup();
});

describe('Manage tools', () => {
  it('opens Settings, Tools on the chat’s account', async () => {
    const session = new LiveSession('s1', (run) => run());
    show(SlotHarness, {
      component: LoadedTab,
      props: { session, chat: chat('s1', 'p1', { profileId: 'home5678' }), reads },
    });
    expect(ui.settings.open).toBe(false);
    await click($('[data-manage-tools]'));
    expect(ui.settings.open).toBe(true);
    expect(ui.settings.section).toBe('tools');
    expect(ui.settings.focus).toEqual({ account: 'home5678' });
  });
});
