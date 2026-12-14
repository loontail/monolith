// New chat's tab makes its page a frame after it comes: the click that brought it is on screen first.

import { flushSync, type Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TabRef } from '$lib/layout/strip';
import { app, ui } from '$lib/stores';
import { project } from '$lib/testing';
import { all, cleanup, settle, show } from '@monolith/design-system/dom';
import TabOf from './NewTab.svelte';

const NewTab = TabOf as unknown as Component<Record<string, unknown>>;
const tab: TabRef = { id: 'new', kind: 'new', title: '', projectId: 'atlas', chatId: null };

beforeEach(() => {
  app.projectsRead = true;
  app.projects = [project('atlas', 'atlas')];
  ui.composerProjectId = 'atlas';
});
afterEach(async () => {
  await cleanup();
  app.projects = [];
  app.projectsRead = false;
  ui.composerProjectId = null;
});

describe('New chat’s tab', () => {
  it('makes its page a frame after it comes, and takes it away as it goes', async () => {
    const props = $state({ tab, visible: true });
    show(NewTab, props);
    expect(all('[data-new-chat]')).toHaveLength(0);
    await settle();
    expect(all('[data-new-chat]')).toHaveLength(1);
    props.visible = false;
    flushSync();
    expect(all('[data-new-chat]')).toHaveLength(0);
    // Back: again a frame later.
    props.visible = true;
    flushSync();
    expect(all('[data-new-chat]')).toHaveLength(0);
    await settle();
    expect(all('[data-new-chat]')).toHaveLength(1);
  });
});
