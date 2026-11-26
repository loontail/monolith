// New chat's project whose folder is missing (docs/design/redesign/chat.md 2.1): its line says so,
// "Locate" moves the project to the folder the user picks, and a move that was refused says why.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { $, all, cleanup, click, settle, show } from '$lib/components/ui/dom';
import { i18n } from '$lib/i18n/index.svelte';
import { app, projectSettings, ui } from '$lib/stores';
import { project } from '$lib/testing';
import NewChat from './NewChat.svelte';

const t = i18n.t;
const notices = () => all('[data-new-chat] [role="status"], [data-new-chat] [role="alert"]');
const text = () => notices().map((el) => el.textContent?.replace(/\s+/gu, ' ').trim());
const locate = () =>
  all('[data-new-chat] button').find((b) => b.textContent?.trim() === t('home.locate')) ?? null;

beforeEach(() => {
  app.projectsRead = true;
  app.projects = [project('atlas', 'atlas', { missing: true })];
  ui.composerProjectId = 'atlas';
});
afterEach(async () => {
  await cleanup();
  vi.restoreAllMocks();
  app.projects = [];
  app.projectsRead = false;
  ui.composerProjectId = null;
});

describe('New chat in a project whose folder is missing', () => {
  it('says so and offers Locate, which moves the project to the picked folder', async () => {
    const moved = vi.spyOn(projectSettings, 'locate').mockImplementation(async () => {
      app.projects = [project('atlas', 'atlas', { path: 'D:\\atlas' })];
      return { ok: true };
    });
    show(NewChat, {});
    await settle();
    expect(text()).toEqual([`${t('home.missing', { project: 'atlas' })} ${t('home.locate')}`]);
    await click(locate() ?? $('[data-new-chat]'));
    expect(moved).toHaveBeenCalledWith('atlas');
    expect(locate()).toBeNull();
    expect(text().join(' ')).not.toContain(t('home.missing', { project: 'atlas' }));
  });

  it('says why a refused move did not happen, and the line comes back when that is closed', async () => {
    vi.spyOn(projectSettings, 'locate').mockResolvedValue({
      ok: false,
      reason: 'this folder belongs to another project',
    });
    show(NewChat, {});
    await settle();
    await click(locate() ?? $('[data-new-chat]'));
    const why = t('home.notLocated', { reason: 'this folder belongs to another project' });
    expect(text().join(' ')).toContain(why);
    expect(locate()).toBeNull();
    const close = notices()
      .flatMap((el) => [...el.querySelectorAll<HTMLElement>('button')])
      .find((b) => b.getAttribute('aria-label') === t('ui.close'));
    await click(close ?? $('[data-new-chat]'));
    expect(text().join(' ')).not.toContain(why);
    expect(locate()).not.toBeNull();
  });

  it('stays as it is when the picker was closed without a folder', async () => {
    const moved = vi.spyOn(projectSettings, 'locate').mockResolvedValue({ ok: false, reason: null });
    show(NewChat, {});
    await settle();
    await click(locate() ?? $('[data-new-chat]'));
    expect(moved).toHaveBeenCalledTimes(1);
    expect(locate()).not.toBeNull();
    expect(text()).toHaveLength(1);
  });
});
