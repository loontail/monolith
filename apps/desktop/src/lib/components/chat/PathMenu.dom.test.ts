// The path menu of a chat (docs/design/redesign/chat.md 2.8) in a DOM: Add to message puts an `@path`
// in the chat's draft and sends nothing; an archived chat takes no message (2.15), so its menu does
// not offer it.

import { afterEach, describe, expect, it } from 'vitest';
import { all, cleanup, click, settle, show } from '$lib/components/ui/dom';
import type { RootInfo } from '$lib/ipc/bindings';
import { app, sessions } from '$lib/stores';
import { LiveSession } from '$lib/stores/sessions.svelte';
import { chat } from '$lib/testing';
import type { Resolved } from '$lib/workspace/links';
import PathMenu from './PathMenu.svelte';
import { PathMenuState } from './pathMenuState.svelte';

const root = { id: 'r1', kind: 'project', name: 'app', path: 'C:\\src\\app', readOnly: false } as RootInfo;
const resolved: Resolved = {
  target: { scope: { kind: 'chat', id: 'c1' }, base: root.path, path: 'src/main.rs' },
  isDir: false,
  display: 'C:\\src\\app\\src\\main.rs',
  root,
  stat: { kind: 'code', size: 10 } as Resolved['stat'],
};

/** The menu of `src/main.rs`, open, in chat c1 with `draft` typed. */
async function open(archived: boolean, draft = ''): Promise<LiveSession> {
  app.sessions = [chat('c1', 'p1', { archived })];
  const live = new LiveSession('c1');
  live.draft = draft;
  sessions.live.set(live.id, live);
  const menu = new PathMenuState();
  menu.item = { path: 'src/main.rs', line: null, resolved };
  menu.open = true;
  show(PathMenu, { menu, sessionId: 'c1', cwd: root.path });
  await settle();
  return live;
}

const items = () => all('[role="menuitem"]');
const words = () => items().map((el) => el.textContent?.trim());

afterEach(async () => {
  await cleanup();
  sessions.live.delete('c1');
  app.sessions = [];
});

describe('the path menu of a chat', () => {
  it('adds the path to the draft of a chat that takes messages, and sends nothing', async () => {
    const live = await open(false, 'Look at');
    expect(words()).toEqual([
      'Open',
      'Add to message',
      'Show in Explorer',
      'Copy path',
      'Copy relative path',
    ]);
    const add = items().find((el) => el.textContent?.trim() === 'Add to message');
    await click(add as HTMLElement);
    expect(live.draft).toBe('Look at @src/main.rs ');
    expect(live.sending).toBe(false);
  });

  it('offers no Add to message in an archived chat, whose draft stays as it was', async () => {
    const live = await open(true, 'Look at');
    expect(words()).toEqual(['Open', 'Show in Explorer', 'Copy path', 'Copy relative path']);
    expect(live.draft).toBe('Look at');
  });
});
