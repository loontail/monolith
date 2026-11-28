// The graph's authors' pictures (Avatars): the rows of a moment are asked about together, each
// address once per repository, fifty at a time; an author without one is asked about again only when
// a host is connected.

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AvatarAsk } from './api';
import { Avatars, GATHER_MS, MOST } from './avatars.svelte';

afterEach(() => {
  vi.useRealTimers();
});

function host(pictures: Record<string, string> = {}) {
  const asked: { repo: string; asks: AvatarAsk[] }[] = [];
  const api = {
    gitAvatars: vi.fn(async (repo: string, asks: AvatarAsk[]) => {
      asked.push({ repo, asks });
      return {
        status: 'ok' as const,
        data: asks.map((a) => ({ email: a.email, image: pictures[a.email] ?? null })),
      };
    }),
  };
  return { api, asked };
}

const settle = async () => {
  await vi.advanceTimersByTimeAsync(GATHER_MS);
};

describe('the authors’ pictures', () => {
  it('are asked about together, each address once per repository', async () => {
    vi.useFakeTimers();
    const { api, asked } = host({ 'sam@home.example': 'data:image/png;base64,c2Ft' });
    const avatars = new Avatars({ api: () => api, hosts: () => '' });
    avatars.want('r1', 'sam@home.example', 'a1');
    avatars.want('r1', 'Sam@Home.example', 'a2');
    avatars.want('r1', 'kim@work.example', 'b1');
    avatars.want('r2', 'sam@home.example', 'c1');
    avatars.want('r1', 'not an address', 'd1');
    expect(api.gitAvatars).not.toHaveBeenCalled();
    await settle();
    expect(asked).toEqual([
      {
        repo: 'r1',
        asks: [
          { email: 'sam@home.example', commit: 'a1' },
          { email: 'kim@work.example', commit: 'b1' },
        ],
      },
      { repo: 'r2', asks: [{ email: 'sam@home.example', commit: 'c1' }] },
    ]);
    expect(avatars.of('r1', 'SAM@home.example')).toBe('data:image/png;base64,c2Ft');
    expect(avatars.of('r1', 'kim@work.example')).toBeNull();
    // Drawn again: nothing is asked again.
    avatars.want('r1', 'kim@work.example', 'b1');
    await settle();
    expect(api.gitAvatars).toHaveBeenCalledTimes(2);
  });

  it('are asked about fifty at a time', async () => {
    vi.useFakeTimers();
    const { api, asked } = host();
    const avatars = new Avatars({ api: () => api, hosts: () => '' });
    for (let i = 0; i < MOST + 10; i++) avatars.want('r', `a${i}@x.example`, `c${i}`);
    await settle();
    expect(asked.map((a) => a.asks.length)).toEqual([MOST, 10]);
  });

  it('of an author without one are asked about again once a host is connected', async () => {
    vi.useFakeTimers();
    // Before the profiles are read, what they say is not known yet: not a change.
    let hosts: string | null = null;
    const pictures: Record<string, string> = { 'sam@home.example': 'data:image/png;base64,c2Ft' };
    const { api, asked } = host(pictures);
    const avatars = new Avatars({ api: () => api, hosts: () => hosts });
    avatars.want('r', 'sam@home.example', 'a');
    avatars.want('r', 'kim@work.example', 'b');
    await settle();
    hosts = 'h1:connected:full';
    avatars.want('r', 'kim@work.example', 'b');
    await settle();
    expect(asked).toHaveLength(1);
    hosts = 'h1:connected:full h2:connected:full';
    pictures['kim@work.example'] = 'data:image/png;base64,a2lt';
    avatars.want('r', 'sam@home.example', 'a');
    avatars.want('r', 'kim@work.example', 'b');
    await settle();
    expect(asked[1]?.asks).toEqual([{ email: 'kim@work.example', commit: 'b' }]);
    expect(avatars.of('r', 'kim@work.example')).toBe('data:image/png;base64,a2lt');
  });

  it('leave the letters when they cannot be read', async () => {
    vi.useFakeTimers();
    const api = { gitAvatars: vi.fn(async () => Promise.reject(new Error('gone'))) };
    const avatars = new Avatars({ api: () => api, hosts: () => '' });
    avatars.want('r', 'sam@home.example', 'a');
    await settle();
    expect(avatars.of('r', 'sam@home.example')).toBeNull();
  });
});
