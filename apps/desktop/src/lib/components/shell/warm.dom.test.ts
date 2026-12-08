// After the start, the latest chats of the project in view are read ahead, one at a time, until the
// user acts.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { CHAT } from '$lib/dev/mocks/reference';
import { runtime, useRuntime } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import { app, layout, sessions } from '$lib/stores';
import { WARM_CHATS, warmChats } from './warm';

/** The chats whose events were read, in the order they were. */
const read = () => [...sessions.live.values()].filter((s) => s.attached).map((s) => s.id);
const later = (ms: number) => new Promise((done) => setTimeout(done, ms));

let end = () => {};
beforeEach(async () => {
  await installDevMocks('ref');
  await app.load();
  for (const id of [...sessions.live.keys()]) sessions.forget(id);
  // The project in view: the one of the oldest chat, which is not read itself.
  layout.showChat(CHAT.sketch, app.chat(CHAT.sketch)?.session.projectId ?? null);
});
afterEach(() => {
  end();
  layout.dropChat(CHAT.sketch);
});

describe('reading the latest chats ahead', () => {
  it('reads the latest of the project in view, one at a time, as many as it reads at most', async () => {
    end = warmChats({ after: 0, gap: 0 });
    await vi.waitFor(() => expect(read()).toHaveLength(WARM_CHATS));
    await later(50);
    // The project's own, the latest first; another project's chats and the oldest are not.
    expect(read()).toEqual([CHAT.working, CHAT.decide, CHAT.done, CHAT.limit]);
  });

  it('tries a chat whose events cannot be read once, and reads the next ones instead', async () => {
    const now = runtime();
    const failed: string[] = [];
    const attachEvents: Runtime['sessions']['attachEvents'] = async (id, ...rest) => {
      if (id !== CHAT.working) return now.sessions.attachEvents(id, ...rest);
      failed.push(id);
      throw new Error('the disk is busy');
    };
    useRuntime({ ...now, sessions: { ...now.sessions, attachEvents } });
    try {
      end = warmChats({ after: 0, gap: 0 });
      await vi.waitFor(() => expect(read()).toHaveLength(WARM_CHATS - 1));
      await later(50);
      expect([failed, read()]).toEqual([[CHAT.working], [CHAT.decide, CHAT.done, CHAT.limit]]);
      expect(sessions.get(CHAT.working)?.attachError).not.toBeNull();
    } finally {
      useRuntime(now);
    }
  });

  it('reads nothing once the user acted', async () => {
    end = warmChats({ after: 30, gap: 0 });
    window.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await later(120);
    expect(read()).toEqual([]);
  });

  it('stops between two chats when the user acts', async () => {
    end = warmChats({ after: 0, gap: 80 });
    await vi.waitFor(() => expect(read()).toHaveLength(1));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    await later(200);
    expect(read()).toEqual([CHAT.working]);
  });
});
