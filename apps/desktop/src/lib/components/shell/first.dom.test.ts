// What New chat cannot start without (docs/design/redesign/shell.md 2.11): a row with one action for
// each missing thing, a check for what came, the composer's focus when nothing is missing.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { $, all, cleanup, click, settle, show } from '$lib/components/ui/dom';
import { useRuntime, type Runtime } from '$lib/runtime';
import type { CliInfo, ProfileView } from '$lib/runtime/types';
import { accounts, app, cli, links, projects, win } from '$lib/stores';
import { project } from '$lib/testing';
import FirstSteps from './FirstSteps.svelte';

const CLI: CliInfo = {
  selected: 'C:\\Users\\<user>\\.local\\bin\\claude.exe',
  version: '2.1.331',
  gate: '2.1.330',
  meetsGate: true,
  problem: null,
  candidates: [],
  overrideActive: false,
  thinkingDisplay: true,
  verifiedVersion: '2.1.331',
};
const MISSING: CliInfo = { ...CLI, selected: null, version: null, meetsGate: false, problem: 'none' };
const OLD: CliInfo = {
  ...MISSING,
  candidates: [{ path: 'C:\\x\\claude.exe', version: '2.1.200', source: 'PATH', meetsGate: false }],
};
const view = (label: string, removed = false) =>
  ({ profile: { id: label.toLowerCase(), label }, removed }) as unknown as ProfileView;

let info: CliInfo = CLI;
const status = vi.fn(async () => ({ status: 'ok' as const, data: info }));
/** What the core says of the program, and what was read of it. */
const program = (said: CliInfo) => {
  info = said;
  cli.info = said;
};

const rows = () =>
  all('[data-step]').map((el) => [el.dataset.step, el.textContent?.replace(/\s+/gu, ' ').trim()]);
const button = (step: string) => $(`[data-step="${step}"] button`);

beforeEach(() => {
  useRuntime({ available: true, cli: { status, runtime: status } } as unknown as Runtime);
  program(CLI);
  cli.error = null;
  app.projectsRead = true;
  app.projects = [];
  accounts.views = [];
  vi.spyOn(accounts, 'ready', 'get').mockReturnValue(true);
});
afterEach(async () => {
  await cleanup();
  vi.restoreAllMocks();
  app.projects = [];
  app.projectsRead = false;
  accounts.views = [];
  cli.info = null;
  links.pending = null;
  win.engineFocused = false;
});

describe('the first steps', () => {
  it('list what is missing, one action each', async () => {
    program(MISSING);
    show(FirstSteps, {});
    await settle();
    expect(rows()).toEqual([
      ['program', 'No agent program is installed How to install'],
      ['account', 'Link an AI account Link'],
      ['project', 'Add a project Add'],
    ]);
    expect(button('program').getAttribute('aria-label')).toBe(
      'How to install: No agent program is installed',
    );
  });

  it('say what is wrong with the program that is there', async () => {
    program(OLD);
    accounts.views = [view('Work')];
    app.projects = [project('p1', 'atlas')];
    show(FirstSteps, {});
    await settle();
    expect(rows()).toEqual([['program', 'Claude Code 2.1.200, needs 2.1.330 How to update']]);
  });

  it('are not there while nothing is missing, or while it is not known yet', async () => {
    accounts.views = [view('Work')];
    app.projects = [project('p1', 'atlas')];
    show(FirstSteps, {});
    await settle();
    expect(all('[data-first-steps]')).toEqual([]);
    accounts.views = [];
    app.projectsRead = false;
    await settle();
    expect(all('[data-first-steps]')).toEqual([]);
  });

  it('a removed account is none', async () => {
    accounts.views = [view('Old', true)];
    app.projects = [project('p1', 'atlas')];
    show(FirstSteps, {});
    await settle();
    expect(rows().map(([id]) => id)).toEqual(['account']);
  });

  it('only open: the vendor’s page behind the link dialog, the folder picker, the link dialog', async () => {
    program(MISSING);
    const picked = vi.spyOn(projects, 'addFromPicker').mockResolvedValue(null);
    const linking = vi.spyOn(accounts, 'openAdd').mockImplementation(() => undefined);
    vi.spyOn(accounts, 'canAdd', 'get').mockReturnValue(true);
    show(FirstSteps, {});
    await settle();
    await click(button('program'));
    expect(links.pending?.host).toBe('code.claude.com');
    await click(button('project'));
    expect(picked).toHaveBeenCalledTimes(1);
    await click(button('account'));
    expect(linking).toHaveBeenCalledTimes(1);
  });

  it('turn a thing that came into a check, and go with the last one; the composer has the focus', async () => {
    document.body.innerHTML =
      '<div data-tab-view><div data-composer><textarea id="box"></textarea></div></div>';
    accounts.views = [view('Work')];
    show(FirstSteps, {});
    await settle();
    expect(rows()).toEqual([['project', 'Add a project Add']]);
    accounts.views = [];
    await settle();
    expect(rows().map(([id]) => id)).toEqual(['account', 'project']);
    accounts.views = [view('Work')];
    await settle();
    expect(rows()).toEqual([
      ['account', 'Work'],
      ['project', 'Add a project Add'],
    ]);
    app.projects = [project('p1', 'atlas')];
    await settle();
    await settle();
    expect(all('[data-first-steps]')).toEqual([]);
    expect(document.activeElement?.id).toBe('box');
  });

  it('look for the program again when the window gets the focus', async () => {
    const stop = win.init();
    window.dispatchEvent(new Event('blur'));
    program(MISSING);
    show(FirstSteps, {});
    await settle();
    status.mockClear();
    info = CLI;
    window.dispatchEvent(new Event('focus'));
    await vi.waitFor(() => expect(status).toHaveBeenCalledTimes(1));
    await settle();
    expect(rows()).toEqual([
      ['program', 'Claude Code 2.1.331'],
      ['account', 'Link an AI account Link'],
      ['project', 'Add a project Add'],
    ]);
    // Nothing is missing of it any more: it is not asked again.
    window.dispatchEvent(new Event('blur'));
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(status).toHaveBeenCalledTimes(1);
    stop();
  });
});
