// The problems of the app on screen: what needs the user now in
// the strip over the content, everything else in Settings › About, each with its words and action. A
// setting that was not saved has its strip only while Settings is closed.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { $, all, cleanup, click, settle, show } from '$lib/components/ui/dom';
import { i18n } from '$lib/i18n/index.svelte';
import { commands } from '$lib/ipc/bindings';
import { app, cli, settings, ui } from '$lib/stores';
import AboutPage from '../settings/AboutPage.svelte';
import ProblemStrip from './ProblemStrip.svelte';

const info = (warnings: string[], debug = true) =>
  ({
    name: 'Monolith',
    version: '0.1.0',
    debug,
    dataRoot: 'C:\\Users\\<user>\\AppData\\Local\\Monolith-dev',
    storage: 'database',
    warnings: warnings.map((code) => ({ code, detail: null })),
    build: { target: 'x86_64-pc-windows-msvc', profile: 'debug', tauriVersion: '2', webviewVersion: null },
  }) as never;
const runtime = (warnings: { code: string; detail: string | null }[]) => ({
  bridgePort: null,
  bridgeRejected: 0,
  bundledConpty: false,
  runningSessions: 0,
  warnings,
});

/** The two take no props. */
type Propless = Component<Record<string, never>, Record<string, unknown>, ''>;
const strip = () => show(ProblemStrip as unknown as Propless, {});
const about = () => show(AboutPage as unknown as Propless, {});
const ABOUT = '[data-settings-group="problems"]';
const shown = (selector: string) => all(`${selector} [data-problem]`).map((el) => el.dataset.problem);
/** The strip's: the ones outside About. */
const inStrip = () =>
  all('[data-problem]')
    .filter((el) => !el.closest(ABOUT))
    .map((el) => el.dataset.problem);
const words = (id: string) => $(`[data-problem="${id}"]`).textContent?.replace(/\s+/gu, ' ').trim();
const buttons = (id: string) => all(`[data-problem="${id}"] button`).map((b) => b.textContent?.trim());

beforeEach(() => {
  // About reads the programs when it opens.
  vi.spyOn(commands, 'programsStatus').mockResolvedValue({ status: 'ok', data: [] });
});

afterEach(async () => {
  await cleanup();
  app.info = null;
  app.unreachable = false;
  cli.runtime = null;
  settings.failed.clear();
  ui.closeSettings();
  vi.restoreAllMocks();
});

describe('the problems of the app', () => {
  it('stand in the strip or in About, each once, with its words', async () => {
    app.info = info(['foldersNotProtected', 'loggingDegraded']);
    cli.runtime = runtime([
      { code: 'databaseUnavailable', detail: null },
      { code: 'bridgeUnavailable', detail: 'port in use' },
      { code: 'providerVariablesIgnored', detail: 'ANTHROPIC_BASE_URL' },
      { code: 'devCliOverride', detail: 'C:\\src\\target\\debug\\fake-claude.exe' },
    ]);
    settings.failed.set('ui.theme', 'disk full');
    strip();
    about();
    await settle();
    expect(inStrip()).toEqual(['runtime:databaseUnavailable', `setting:${settings.failures}`]);
    // A band of the sheet, on its tone: the tab on screen grows out of the sheet into it.
    const band = $('[data-problem="runtime:databaseUnavailable"]').classList;
    expect([
      band.contains('surface-ground'),
      band.contains('surface-card'),
      band.contains('border-b'),
    ]).toEqual([true, false, true]);
    expect(words('runtime:databaseUnavailable')).toBe(
      'The database is not available, so chats cannot be stored. Open logs',
    );
    expect(shown(ABOUT)).toEqual([
      'foldersNotProtected',
      'loggingDegraded',
      'runtime:bridgeUnavailable',
      'runtime:providerVariablesIgnored',
      'runtime:devCliOverride',
    ]);
    const text = $(ABOUT).textContent ?? '';
    expect(text).toContain(i18n.t('shell.problem.bridgeUnavailable'));
    expect(text).toContain(
      i18n.t('shell.problem.devCliOverride', { detail: 'C:\\src\\target\\debug\\fake-claude.exe' }),
    );
    expect(text).toContain(
      i18n.t('shell.problem.providerVariablesIgnored', { detail: 'ANTHROPIC_BASE_URL' }),
    );
  });

  it('offer their one action: the logs, or reading again', async () => {
    const logs = vi.spyOn(commands, 'openLogsFolder').mockResolvedValue({ status: 'ok', data: null });
    const again = vi.spyOn(app, 'load').mockResolvedValue();
    app.info = info(['foldersNotProtected', 'loggingDegraded']);
    app.unreachable = true;
    about();
    strip();
    await settle();
    expect(buttons('foldersNotProtected')).toEqual(['Open logs']);
    expect(buttons('loggingDegraded')).toEqual([]);
    expect(buttons('unreachable')).toEqual(['Try again', '']);
    await click($('[data-problem="foldersNotProtected"] button'));
    expect(logs).toHaveBeenCalledOnce();
    await click(all('[data-problem="unreachable"] button')[0] as HTMLElement);
    expect(again).toHaveBeenCalledOnce();
  });

  it('of a setting that was not saved: the last reason, and no strip while Settings is open', async () => {
    settings.failed.set('ui.theme', 'disk full');
    settings.failed.set('ui.textSize', 'locked');
    strip();
    await settle();
    const id = `setting:${settings.failures}`;
    expect(inStrip()).toEqual([id]);
    expect(words(id)).toBe(`${i18n.t('shell.problem.notSaved', { message: 'locked' })} Try again`);
    ui.openSettings('appearance');
    await settle();
    expect(inStrip()).toEqual([]);
    ui.closeSettings();
    await settle();
    expect(inStrip()).toEqual([id]);
  });

  it('of a setting that was not saved: Try again saves it', async () => {
    const set = vi
      .spyOn(commands, 'settingsSet')
      .mockResolvedValueOnce({ status: 'error', error: { kind: 'storage', message: 'disk full' } } as never)
      .mockResolvedValue({ status: 'ok', data: null });
    vi.spyOn(commands, 'settingsGetAll').mockResolvedValue({ status: 'ok', data: {} } as never);
    await settings.set('ui.theme', 'light');
    strip();
    await settle();
    const id = `setting:${settings.failures}`;
    expect(inStrip()).toEqual([id]);
    expect(words(id)).toBe('A setting could not be saved: disk full Try again');
    await click(all(`[data-problem="${id}"] button`)[0] as HTMLElement);
    await vi.waitFor(() => expect(inStrip()).toEqual([]));
    expect(set).toHaveBeenLastCalledWith('ui.theme', 'light');
    expect(settings.theme).toBe('light');
    await settings.set('ui.theme', 'dark');
  });

  it('a strip that is closed is gone for the run, until what it says comes back', async () => {
    cli.runtime = runtime([{ code: 'databaseUnavailable', detail: null }]);
    strip();
    await settle();
    await click($('[data-problem] button[aria-label="Close"]'));
    expect(inStrip()).toEqual([]);
    await cleanup();
    strip();
    await settle();
    expect(inStrip()).toEqual([]);
    // The database answers again, and later does not.
    cli.runtime = runtime([]);
    await settle();
    cli.runtime = runtime([{ code: 'databaseUnavailable', detail: null }]);
    await settle();
    expect(inStrip()).toEqual(['runtime:databaseUnavailable']);
  });

  it('a core that never answered is the centre’s, not a strip', async () => {
    const was = { loaded: app.loaded, chats: app.chatsRead, projects: app.projectsRead };
    app.unreachable = true;
    app.loaded = false;
    strip();
    await settle();
    expect(inStrip()).toEqual(['unreachable']);
    // `noCore`: the core was asked, did not answer, and nothing was read.
    app.loaded = true;
    app.chatsRead = false;
    app.projectsRead = false;
    try {
      await settle();
      expect(inStrip()).toEqual([]);
    } finally {
      app.loaded = was.loaded;
      app.chatsRead = was.chats;
      app.projectsRead = was.projects;
    }
  });

  it('of a debug override are not listed in a release build', async () => {
    app.info = info([], false);
    cli.runtime = runtime([{ code: 'devFakeKnobs', detail: 'FAKE_CLAUDE_SCRIPT' }]);
    about();
    await settle();
    expect(document.querySelector(ABOUT)).toBeNull();
  });
});
