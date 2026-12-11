// The link dialog in a DOM: its three forms, what has the focus,
// and that nothing opens without a click.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { commands } from '$lib/ipc/bindings';
import { links } from '$lib/stores';
import type { LinkPane } from '$lib/stores/links.svelte';
import { $, all, cleanup, click, focused, press, settle, show } from '@monolith/design-system/dom';
import LinkDialog from './LinkDialog.svelte';

let opened: string[];
let shows: boolean;
let answer: (() => void) | null;
let before: LinkPane | null;

const buttons = () =>
  all('[data-link-dialog] button:not([data-dialog-close])').map((b) => b.textContent?.trim());
const title = () => $('[data-link-dialog] [role="heading"]').textContent?.trim();

beforeEach(() => {
  opened = [];
  shows = true;
  answer = null;
  before = links.pane;
  links.pane = {
    open: (url) => opened.push(url),
    check: () =>
      new Promise((done) => {
        answer = () => done(shows);
      }),
  };
  show(LinkDialog, {});
});
afterEach(async () => {
  links.cancel();
  links.pane = before;
  await cleanup();
  vi.restoreAllMocks();
});

describe('the link dialog', () => {
  it('shows the whole address and offers both browsers, Open here once the core allowed it', async () => {
    const system = vi.spyOn(commands, 'openExternalUrl');
    links.request('https://tracker.example.org/issues/214');
    await settle();
    expect(title()).toBe('Open tracker.example.org?');
    expect($('[data-link-address]').textContent?.trim()).toBe('https://tracker.example.org/issues/214');
    expect(buttons()).toEqual(['Cancel', 'System browser', 'Open here']);
    expect(($('[data-link-pane]') as HTMLButtonElement).disabled).toBe(true);
    expect(focused()).toBe('System browser');
    answer?.();
    await settle();
    expect(($('[data-link-pane]') as HTMLButtonElement).disabled).toBe(false);
    expect(focused()).toBe('Open here Enter');
    expect([opened, system.mock.calls.length]).toEqual([[], 0]);
    await click('[data-link-pane]');
    expect(opened).toEqual(['https://tracker.example.org/issues/214']);
    expect(all('[data-link-dialog]')).toEqual([]);
  });

  it('offers only the system browser where Monolith’s would not show the page', async () => {
    shows = false;
    links.request('https://claude.ai/settings');
    await settle();
    answer?.();
    await settle();
    expect(buttons()).toEqual(['Cancel', 'System browser Enter']);
    expect($('[data-link-system]').className).toContain('bg-primary');
    expect($('[data-link-dialog]').dataset.linkDialog).toBe('system');
  });

  it('opened from a page’s menu asks nobody and offers the system browser', async () => {
    links.request('https://example.org/', { pane: false });
    await settle();
    expect(answer).toBeNull();
    expect(buttons()).toEqual(['Cancel', 'System browser Enter']);
    expect(focused()).toBe('System browser Enter');
  });

  it('marks an address that is not encrypted', async () => {
    links.request('http://plain.example:8080/a');
    await settle();
    expect(title()).toBe('Open plain.example:8080?');
    expect($('[data-link-address] .text-attention').textContent).toBe('http://');
    expect($('[data-link-address]').textContent?.trim()).toBe('http://plain.example:8080/a');
  });

  it('is Cancel on Esc, and nothing opens', async () => {
    const system = vi.spyOn(commands, 'openExternalUrl');
    links.request('https://example.org/');
    await settle();
    await press('Escape');
    expect([links.pending, all('[data-link-dialog]').length, system.mock.calls.length]).toEqual([null, 0, 0]);
  });

  it('says why a link does not open at all', async () => {
    links.request('javascript:alert(1)');
    await settle();
    expect(title()).toBe('This link does not open');
    expect($('[data-link-dialog] [data-dialog-description]').textContent?.trim()).toBe(
      'Only http and https addresses open.',
    );
    expect(buttons()).toEqual(['Close']);
    await click('[data-link-close]');
    expect([links.problem, all('[data-link-dialog]').length]).toEqual([null, 0]);
  });

  it('stays with the reason where the system browser could not be started', async () => {
    vi.spyOn(commands, 'openExternalUrl').mockResolvedValue({
      status: 'error',
      error: { kind: 'platform', message: 'no browser' },
    });
    links.request('https://example.org/', { pane: false });
    await settle();
    await click('[data-link-system]');
    expect($('[data-link-dialog] [role="alert"]').textContent?.trim()).toBe(
      'The system browser could not be started: no browser',
    );
    expect(buttons()).toEqual(['Cancel', 'System browser Enter']);
  });
});
