// The viewer frames over a view a Handover makes: a frame whose view comes behind the one that shows
// stays out of sight, drawing in its place, until its view shows; the one that goes keeps its own.

import { flushSync, type Component } from 'svelte';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { targetId, type TabTarget } from '$lib/layout/strip';
import { layout } from '$lib/stores';
import { frames, PAGE_URL } from '$lib/viewers/frames.svelte';
import { all, cleanup, settle, show } from '../ui/dom';
import FrameHandedOverOf from './fixtures/FrameHandedOver.svelte';

const FrameHandedOver = FrameHandedOverOf as unknown as Component<Record<string, unknown>>;

type At = { key: 'text' | 'frame'; owner: string; waiting: 'text' | 'frame' | null; hidden?: boolean };

const lease = (owner: string) => frames.leases.find((l) => l.owner === owner);
const frame = (owner: string) => all('[data-viewer-owner]').find((f) => f.dataset.viewerOwner === owner);

/** A file's tab, whose frame the host keeps while it is open. */
function tab(path: string): string {
  const target: TabTarget = { scope: { kind: 'project', id: 'p1' }, base: 'C:\\src\\p1', path };
  const id = targetId('file', target);
  layout.open({ id, kind: 'file', title: path, target, mode: 'preview' });
  return id;
}

/** The pages the frames show: none here (the viewer origin is not served in a test). */
const pages = PAGE_URL as Record<string, string>;
const pdf = pages.pdf ?? '';

beforeAll(() => {
  pages.pdf = 'about:blank';
});

afterAll(() => {
  pages.pdf = pdf;
});

afterEach(async () => {
  await cleanup();
  layout.forceClose(layout.tabs.map((t) => t.id));
  frames.sweep(new Set());
});

describe('a viewer frame in a view switched to', () => {
  it('stays veiled while its view comes, and shows with it', async () => {
    const owner = tab('spec.pdf');
    const at = $state<At>({ key: 'text', owner, waiting: null });
    show(FrameHandedOver, { at });
    await settle();
    at.key = 'frame';
    at.waiting = 'frame';
    flushSync();
    await settle();
    // In its place, out of sight and out of reach; the words still show.
    expect([lease(owner)?.veiled, lease(owner)?.rect !== null, all('[data-text]').length]).toEqual([
      true,
      true,
      1,
    ]);
    expect([frame(owner)?.classList.contains('opacity-0'), frame(owner)?.hasAttribute('inert')]).toEqual([
      true,
      true,
    ]);
    at.waiting = null;
    flushSync();
    await settle();
    expect([lease(owner)?.veiled, all('[data-text]').length]).toEqual([false, 0]);
    expect([frame(owner)?.classList.contains('visible'), frame(owner)?.hasAttribute('inert')]).toEqual([
      true,
      false,
    ]);
  });

  it('keeps showing over the view that goes until the next shows', async () => {
    const owner = tab('plan.pdf');
    const at = $state<At>({ key: 'frame', owner, waiting: null });
    show(FrameHandedOver, { at });
    await settle();
    at.key = 'text';
    at.waiting = 'text';
    flushSync();
    await settle();
    // The words wait: the frame shows over its view, which goes only then.
    expect([lease(owner)?.veiled, frame(owner)?.classList.contains('visible')]).toEqual([false, true]);
    at.waiting = null;
    flushSync();
    await settle();
    expect([
      all('[data-text]').length,
      lease(owner)?.rect,
      frame(owner)?.classList.contains('invisible'),
    ]).toEqual([1, null, true]);
  });
});

describe('the frames’ host', () => {
  it('is cut by the round corners of the island a file’s tab is, which its frames stand outside', async () => {
    const owner = tab('corner.pdf');
    show(FrameHandedOver, { at: { key: 'frame', owner, waiting: null } });
    await settle();
    const host = document.querySelector<HTMLElement>('[data-viewer-frames]');
    expect(host?.closest('[data-island]')).toBeNull();
    expect([host?.classList.contains('overflow-hidden'), host?.classList.contains('rounded-lg')]).toEqual([
      true,
      true,
    ]);
  });
});

describe('a viewer frame of a tab kept while another shows', () => {
  it('is out of the way while its tab is hidden, and over its slot again when it shows', async () => {
    const owner = tab('kept.pdf');
    const at = $state<At>({ key: 'frame', owner, waiting: null, hidden: false });
    show(FrameHandedOver, { at });
    await settle();
    expect([lease(owner)?.rect !== null, frame(owner)?.classList.contains('visible')]).toEqual([true, true]);
    at.hidden = true;
    flushSync();
    await settle();
    // Over another tab it would cover what that tab shows.
    expect([
      lease(owner)?.rect,
      frame(owner)?.classList.contains('invisible'),
      frame(owner)?.hasAttribute('inert'),
    ]).toEqual([null, true, true]);
    at.hidden = false;
    flushSync();
    await settle();
    expect([lease(owner)?.rect !== null, frame(owner)?.classList.contains('visible')]).toEqual([true, true]);
  });
});
