// New chat: its head a chat's, its account alone (the tab and the side bar's switcher say the rest);
// the card under the heading is the task, its empty field says what `@` and `/` do, and its foot starts
// with where in the project the chat starts, then the model and the mode; a project whose folder is
// missing says so, "Locate" moves the project to the folder the user picks, and a move that was
// refused says why; `@` lists the folder the chat will run in.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { $, all, cleanup, click, settle, show } from '@monolith/design-system/dom';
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

describe('New chat’s page and card', () => {
  const plate = (part: 'project' | 'start' | 'model') =>
    document.querySelector<HTMLElement>(`[data-new-chat] [data-chip="${part}"]`);
  const card = () => $('[data-new-chat] [data-composer-card]');
  /** The plates on the rail under the card, in their order. */
  const plates = () => all('[data-new-chat] [data-composer-rail] [data-chip]').map((el) => el.dataset.chip);
  const until = async (what: () => boolean) => {
    for (let i = 0; i < 100 && !what(); i++) await settle();
    expect(what()).toBe(true);
  };

  it('has a chat’s head, with no title and no panels, then its heading', async () => {
    app.projects = [];
    ui.composerProjectId = null;
    layout.floating = true;
    show(NewChat, {});
    await settle();
    // The tab says "New chat", the side bar's switcher the project; the head is the one its chat has,
    // here with no account to show yet, and no menu: there is no chat.
    const head = $('[data-new-chat] > [data-chat-head]');
    expect(head.dataset.chatHead).toBe('new');
    expect(head.hasAttribute('data-pane-head')).toBe(true);
    expect(head.querySelector('[data-chat-menu-button], [data-chat-title]')).toBeNull();
    expect(document.querySelector('[data-new-chat] [data-draft-account]')).toBeNull();
    expect(all('[data-new-chat] [data-panel-button]')).toEqual([]);
    expect(plate('start')).toBeNull();
    // The page starts with its heading.
    expect($('[data-new-chat] h1').textContent?.trim()).toBe(t('home.title'));
  });

  it('says in its empty field what `@` and `/` do; no keys by Send', async () => {
    show(NewChat, {});
    await settle();
    const box = $('[data-new-chat] textarea') as HTMLTextAreaElement;
    expect(box.placeholder).toBe(t('home.placeholder'));
    expect(box.placeholder).toContain('@ adds a file');
    expect(box.placeholder).toContain('/ runs a command');
    expect(card().querySelector('code')).toBeNull();
  });

  it('has no place to start in a project whose folder is missing', async () => {
    show(NewChat, {});
    await settle();
    expect(plate('start')).toBeNull();
  });

  describe('in the reference', () => {
    beforeEach(async () => {
      await installDevMocks('ref');
      await Promise.all([app.load(), accounts.load(), limits.load()]);
      ui.composerProjectId = ATLAS;
    });

    it('says where it starts first among the plates under the card; the card is the task', async () => {
      layout.floating = true;
      show(NewChat, {});
      await until(() => plate('start') !== null);
      // "Starts in: main", a plate as the model's and the mode's are, before them.
      expect(plate('start')?.textContent?.replace(/\s+/gu, ' ').trim()).toBe(
        t('home.start.chip', { place: 'main' }),
      );
      expect(plate('start')?.getAttribute('aria-label')).toBe(t('home.start.chip', { place: 'main' }));
      expect(plates()).toEqual(['start', 'model', 'mode']);
      expect(plate('project')).toBeNull();
      // Its head has the account its chat starts under, where the chat will show its own; nothing
      // names the project: the side bar's switcher does.
      expect($('[data-new-chat] [data-chat-head] [data-draft-account]')).not.toBeNull();
      expect(document.querySelector('[data-new-chat] [data-new-chat-project]')).toBeNull();
      // The card holds the task over its foot, which starts with Attach and ends with Send; the
      // plates stand under the card, outside it.
      expect(card().firstElementChild?.querySelector('textarea')).not.toBeNull();
      const foot = $('[data-new-chat] [data-composer-card] [data-composer-row]');
      expect(foot.querySelector('[data-attach]')).not.toBeNull();
      expect(foot.querySelector('[data-send]')).not.toBeNull();
      expect(card().querySelector('[data-chip]')).toBeNull();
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
      expect(plate('start')?.textContent).not.toContain('main');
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
      await until(() => plate('model') !== null);
      for (let i = 0; i < 10; i++) await settle();
      expect(plate('start')).toBeNull();
      expect(plates()).toEqual(['model', 'mode']);
    });
  });
});
