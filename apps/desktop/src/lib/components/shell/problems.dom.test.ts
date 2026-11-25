// The problems of the app on screen (docs/design/redesign/shell.md 2.16): what needs the user now in
// the strip over the content, everything else in Settings › About, each with its words and action.

import type { Component } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { $, all, cleanup, click, settle, show } from '$lib/components/ui/dom';
import { i18n } from '$lib/i18n/index.svelte';
import { commands } from '$lib/ipc/bindings';
import { app, cli, settings } from '$lib/stores';
import AboutSection from '../settings/AboutSection.svelte';
import ProblemStrip from './ProblemStrip.svelte';

/** The two take no props and use no runes: their type is a legacy component's. */
const Strip = ProblemStrip as unknown as Component<Record<string, never>, Record<string, unknown>, ''>;
const About = AboutSection as unknown as Component<Record<string, never>, Record<string, unknown>, ''>;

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

const shown = (selector: string) => all(`${selector} [data-problem]`).map((el) => el.dataset.problem);
/** The strip's: the ones outside About. */
const inStrip = () =>
  all('[data-problem]')
    .filter((el) => !el.closest('[data-about-problems]'))
    .map((el) => el.dataset.problem);

afterEach(async () => {
  await cleanup();
  app.info = null;
  app.unreachable = false;
  cli.runtime = null;
  settings.saveError = null;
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
    settings.saveError = { kind: 'storage', message: 'disk full' } as never;
    show(Strip, {});
    show(About, {});
    await settle();
    expect(inStrip()).toEqual(['runtime:databaseUnavailable', 'setting:disk full']);
    expect(shown('[data-about-problems]')).toEqual([
      'foldersNotProtected',
      'loggingDegraded',
      'runtime:bridgeUnavailable',
      'runtime:providerVariablesIgnored',
      'runtime:devCliOverride',
    ]);
    const text = $('[data-about-problems]').textContent ?? '';
    expect(text).toContain(i18n.t('warning.runtime.bridgeUnavailable'));
    expect(text).toContain(
      i18n.t('warning.runtime.devCliOverride', { detail: 'C:\\src\\target\\debug\\fake-claude.exe' }),
    );
    expect(text).toContain(
      i18n.t('warning.runtime.providerVariablesIgnored', { detail: 'ANTHROPIC_BASE_URL' }),
    );
  });

  it('offer their one action: the logs, or reading again', async () => {
    const logs = vi.spyOn(commands, 'openLogsFolder').mockResolvedValue({ status: 'ok', data: null });
    const again = vi.spyOn(app, 'load').mockResolvedValue();
    app.info = info(['foldersNotProtected', 'loggingDegraded']);
    app.unreachable = true;
    show(About, {});
    show(Strip, {});
    await settle();
    const buttons = (id: string) => all(`[data-problem="${id}"] button`).map((b) => b.textContent?.trim());
    expect(buttons('foldersNotProtected')).toEqual(['Open logs']);
    expect(buttons('loggingDegraded')).toEqual([]);
    expect(buttons('unreachable')).toEqual(['Try again', '']);
    await click($('[data-problem="foldersNotProtected"] button'));
    expect(logs).toHaveBeenCalledOnce();
    await click(all('[data-problem="unreachable"] button')[0] as HTMLElement);
    expect(again).toHaveBeenCalledOnce();
  });

  it('a strip that is closed is gone for the run', async () => {
    cli.runtime = runtime([{ code: 'databaseUnavailable', detail: null }]);
    show(Strip, {});
    await settle();
    await click($('[data-problem] button[aria-label="Close"]'));
    expect(inStrip()).toEqual([]);
    await cleanup();
    show(Strip, {});
    await settle();
    expect(inStrip()).toEqual([]);
  });

  it('of a debug override are not listed in a release build', async () => {
    app.info = info([], false);
    cli.runtime = runtime([{ code: 'devFakeKnobs', detail: 'FAKE_CLAUDE_SCRIPT' }]);
    show(About, {});
    await settle();
    expect(document.querySelector('[data-about-problems]')).toBeNull();
  });
});
