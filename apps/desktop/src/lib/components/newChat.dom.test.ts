// New chat: its header says where and who ("New chat in" the project, named, and where it starts,
// the account at its end) and has the panels; the card under the heading is the task and its foot;
// a project whose folder is missing says so, "Locate" moves the project to the folder the user
// picks, and a move that was refused says why; `@` lists the folder the chat will run in.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { $, all, cleanup, click, settle, show } from '$lib/components/ui/dom';
import { installDevMocks } from '$lib/dev/mocks';
import { ATLAS, LOONTAIL } from '$lib/dev/mocks/reference';
import { i18n } from '$lib/i18n/index.svelte';
import type { WsScope } from '$lib/ipc/bindings';
import { BYPASS_MODE } from '$lib/runtime/types';
import { accounts, app, layout, limits, projectSettings, sessions, ui, worktrees } from '$lib/stores';
import { project } from '$lib/testing';
import { useWorkspace, workspaceBindings, type WorkspaceApi } from '$lib/workspace';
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
  layout.floating = false;
  vi.restoreAllMocks();
  useWorkspace(workspaceBindings);
  sessions.home.pickWorktree('atlas', null);
  worktrees.byId.clear();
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

describe('New chat’s `@` list', () => {
  it('lists the picked worktree’s folder after `@`, else the project’s', async () => {
    app.projects = [project('atlas', 'atlas')];
    const asked: WsScope[] = [];
    useWorkspace({
      ...workspaceBindings,
      wsRoots: async (scope: WsScope) => {
        asked.push(scope);
        return { status: 'ok', data: [] };
      },
    } as unknown as WorkspaceApi);
    worktrees.byId.set('wt1', {
      id: 'wt1',
      projectId: 'atlas',
      path: 'C:\\trees\\cedar-3f2',
      branch: 'monolith/cedar-3f2',
      base: 'main',
      baseCommit: null,
      mainCheckout: 'C:\\src\\atlas',
      subdir: '',
      ports: null,
      createdAt: 0,
      removedAt: null,
    });
    sessions.home.pickWorktree('atlas', 'wt1');
    show(NewChat, {});
    await settle();
    const at = async (text: string) => {
      const box = $('[data-new-chat] textarea') as HTMLTextAreaElement;
      box.focus();
      box.value = text;
      box.setSelectionRange(text.length, text.length);
      box.dispatchEvent(new InputEvent('input', { bubbles: true }));
      await new Promise((done) => setTimeout(done, 200));
      await settle();
    };
    await at('see @');
    expect(asked).toEqual([{ kind: 'worktree', id: 'wt1' }]);
    sessions.home.pickWorktree('atlas', null);
    await settle();
    await at('see @s');
    expect(asked.at(-1)).toEqual({ kind: 'project', id: 'atlas' });
  });
});

describe('New chat’s header', () => {
  const header = () => $('[data-new-chat] [data-header]');
  const plate = (part: 'project' | 'start') =>
    document.querySelector<HTMLElement>(`[data-new-chat] [data-chip="${part}"]`);
  /** The project, by its name: no plate, nothing to press. */
  const named = () => document.querySelector<HTMLElement>('[data-new-chat] [data-new-chat-project]');
  const buttons = () => all('[data-new-chat] [data-panel-button]').map((b) => b.dataset.panelButton);
  const until = async (what: () => boolean) => {
    for (let i = 0; i < 100 && !what(); i++) await settle();
    expect(what()).toBe(true);
  };

  it('has neither where it starts nor the panels without a project', async () => {
    app.projects = [];
    ui.composerProjectId = null;
    layout.floating = true;
    show(NewChat, {});
    await settle();
    expect(header().textContent?.trim()).toBe(t('shell.tab.new'));
    expect([named(), plate('start'), buttons()]).toEqual([null, null, []]);
  });

  it('names the project of a missing folder, and no place in it to start', async () => {
    show(NewChat, {});
    await settle();
    expect(named()?.textContent?.trim()).toBe('atlas');
    expect(plate('start')).toBeNull();
  });

  describe('in the reference', () => {
    beforeEach(async () => {
      await installDevMocks('ref');
      await Promise.all([app.load(), accounts.load(), limits.load()]);
      ui.composerProjectId = ATLAS;
    });

    it('says New chat in the project, where it starts, and the account at its end; the card is the task', async () => {
      // A narrow window: Files does not open by itself, its buttons are in the header.
      layout.floating = true;
      show(NewChat, {});
      await until(() => plate('start') !== null);
      const words = header().textContent?.replace(/\s+/gu, ' ').trim() ?? '';
      expect(words.startsWith(`${t('shell.tab.new')} ${t('home.in')} atlas / main`)).toBe(true);
      // A slash stands between the project and where in it, as in a path, out of the reading.
      expect($('[data-new-chat-slash]').getAttribute('aria-hidden')).toBe('true');
      // The project is named, with no menu to switch it: the side bar's switcher does that.
      expect(named()?.closest('button, [role="button"]')).toBeNull();
      expect(named()?.querySelector('button, [aria-haspopup]')).toBeNull();
      expect(plate('project')).toBeNull();
      expect(plate('start')?.getAttribute('aria-label')).toBe(t('home.start.chip', { place: 'main' }));
      // The account stands after the header's room, where a chat has its own; the panels after it.
      const parts = [...header().children];
      const room = parts.findIndex((el) => el.matches('[data-header-room]'));
      const account = parts.findIndex((el) => el.querySelector('[data-draft-account]') !== null);
      expect(room).toBeGreaterThan(0);
      expect(account).toBe(room + 1);
      expect(buttons()).toEqual(['changes', 'files']);
      // The card holds the task and its foot, nothing over the text.
      const card = $('[data-new-chat] [data-composer-card]');
      expect(
        card.querySelector('[data-chip="start"], [data-draft-account], [data-new-chat-project]'),
      ).toBeNull();
      expect(card.firstElementChild?.querySelector('textarea')).not.toBeNull();
      // At the card's foot, before Send: `@` and `/` as code.
      expect(all('[data-new-chat-keys] code').map((c) => c.textContent)).toEqual(['@', '/']);
      const foot = $('[data-new-chat] [data-composer-card] [data-composer-row]');
      expect(foot.querySelector('[data-send]')).not.toBeNull();
    });

    it('offers Bypass for the chat its Send starts, behind its own question at the plate', async () => {
      const mode = () => document.querySelector<HTMLElement>('[data-new-chat] [data-chip="mode"]');
      const panel = () => document.querySelector<HTMLElement>('[data-bypass-confirm-panel]');
      const bypassRow = () =>
        all('[role="menuitemradio"]').find((el) => el.textContent?.includes(t('mode.bypass.setup')));
      show(NewChat, {});
      await until(() => mode() !== null);
      await click(mode() ?? $('[data-new-chat]'));
      await until(() => bypassRow() !== undefined);
      await click(bypassRow() ?? $('[data-new-chat]'));
      await until(() => panel() !== null);
      expect(panel()?.textContent).toContain(t('bypass.dialog.title'));
      // A panel at the plate, not a dialog over the page; Cancel has the focus.
      expect(document.querySelector('[role="alertdialog"], [data-dialog]')).toBeNull();
      await until(() => document.activeElement?.hasAttribute('data-safe') === true);
      // Esc cancels, and the focus goes back to the plate.
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await until(() => panel() === null);
      expect(sessions.bypass.prompt).toBeNull();
      expect(sessions.home.bypass).toBeNull();
      await until(() => document.activeElement === mode());
      // Asked again, "Turn on" (its gate takes only the user's own click: the store's call stands for it).
      await click(mode() ?? $('[data-new-chat]'));
      await until(() => bypassRow() !== undefined);
      await click(bypassRow() ?? $('[data-new-chat]'));
      await until(() => panel() !== null);
      expect(await sessions.bypass.confirm()).toBe(true);
      await until(() => mode()?.dataset.modeChip === 'bypass');
      expect(sessions.home.bypassIn(ATLAS, sessions.home.bypass?.profileId ?? null)).toBe(true);
      // Another mode keeps the opt-in: Bypass picked back asks nothing.
      sessions.home.pickMode('default');
      await until(() => mode()?.dataset.modeChip === undefined);
      expect(sessions.home.bypass).not.toBeNull();
      sessions.home.pickMode(BYPASS_MODE);
      await until(() => mode()?.dataset.modeChip === 'bypass');
      expect(panel()).toBeNull();
      sessions.home.inProject(null);
    });

    it('starts in the project folder of several repositories, never on its root repository’s branch', async () => {
      await installDevMocks('ref,git-repos');
      await app.load();
      ui.composerProjectId = ATLAS;
      show(NewChat, {});
      // Once its repositories are read.
      await until(() => plate('start')?.textContent?.includes(t('home.start.folder')) === true);
      const words = header().textContent?.replace(/\s+/gu, ' ').trim() ?? '';
      expect(
        words.startsWith(`${t('shell.tab.new')} ${t('home.in')} atlas / ${t('home.start.folder')}`),
      ).toBe(true);
      expect(words).not.toContain('main');
      expect(plate('start')?.getAttribute('aria-label')).toBe(
        t('home.start.chip', { place: t('home.start.folder') }),
      );
      // Its list says the folder holds them; no branch names it.
      await click(plate('start') ?? $('[data-new-chat]'));
      await until(() => document.querySelector('[data-pick-row][data-value="project.folder"]') !== null);
      const folder = $('[data-pick-row][data-value="project.folder"]');
      expect(folder.textContent?.replace(/\s+/gu, ' ')).toContain(t('home.start.folder'));
      expect(folder.textContent).toMatch(/\d+ repositories in it/u);
      expect(folder.textContent).not.toContain('main');
    });

    it('has no place to start in a folder without a repository or worktrees', async () => {
      ui.composerProjectId = LOONTAIL;
      show(NewChat, {});
      await until(() => named() !== null);
      for (let i = 0; i < 10; i++) await settle();
      expect(named()?.textContent?.trim()).toBe(LOONTAIL);
      expect(plate('start')).toBeNull();
    });
  });
});
