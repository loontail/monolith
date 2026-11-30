// What the side bar keeps of each project: read once, changed by the user's clicks with what the core
// keeps coming back, and a refusal said without changing what was.

import { describe, expect, it, vi } from 'vitest';
import type { ProjectMeta } from '$lib/ipc/client';
import { project } from '$lib/testing';
import { ProjectMetaStore, type ProjectMetaApi } from './projectMeta.svelte';

const ok = <T>(data: T) => ({ status: 'ok' as const, data });
const meta = (over: Partial<ProjectMeta> = {}): ProjectMeta => ({
  look: null,
  pin: null,
  chats: [],
  ...over,
});
const projects = ['a', 'b', 'c'].map((id) => project(id, `${id}-name`));

function store(kept: Record<string, ProjectMeta> = {}) {
  const metas = { ...kept };
  const api: ProjectMetaApi = {
    projectMetas: vi.fn(async () => ok({ ...metas })),
    projectSetLook: vi.fn(async (id, look) => {
      metas[id] = {
        ...(metas[id] ?? meta()),
        look: look ? { glyph: look.glyph, letters: look.letters ?? null, color: look.color ?? null } : null,
      };
      return ok(metas[id] as ProjectMeta);
    }),
    projectSetPins: vi.fn(async (ids) => {
      for (const p of projects)
        metas[p.id] = { ...(metas[p.id] ?? meta()), pin: ids.includes(p.id) ? ids.indexOf(p.id) : null };
      return ok({ ...metas });
    }),
    projectPinChats: vi.fn(async (id, chats) => {
      metas[id] = { ...(metas[id] ?? meta()), chats };
      return ok(metas[id] as ProjectMeta);
    }),
  };
  const failed = vi.fn();
  return { s: new ProjectMetaStore(api, failed), api, failed };
}

describe('the side bar’s projects', () => {
  it('are read once, and a project without anything kept looks as its name makes it', async () => {
    const { s } = store({ b: meta({ pin: 0, look: { glyph: 'rocket', letters: null, color: '#2f7d6b' } }) });
    expect(s.look(project('a', 'a-name')).letters).toBe('AN');
    await s.load();
    expect([s.loaded, s.isPinned('b'), s.isPinned('a')]).toEqual([true, true, false]);
    expect(s.look(project('b', 'b-name'))).toEqual({
      glyph: 'rocket',
      letters: 'BN',
      color: '#2f7d6b',
      emoji: null,
    });
  });

  it('pin at the end, unpin, and move among the pinned', async () => {
    const { s, api } = store();
    await s.pin(projects, 'c', true);
    await s.pin(projects, 'a', true);
    expect(s.pinned(projects).map((p) => p.id)).toEqual(['c', 'a']);
    await s.movePin(projects, 'a', 0);
    expect(s.pinned(projects).map((p) => p.id)).toEqual(['a', 'c']);
    await s.pin(projects, 'a', false);
    expect(s.pinned(projects).map((p) => p.id)).toEqual(['c']);
    expect(api.projectSetPins).toHaveBeenLastCalledWith(['c']);
  });

  it('pin chats at the end of their project’s, and unpin them', async () => {
    const { s } = store();
    await s.pinChat('a', 's1', true);
    await s.pinChat('a', 's2', true);
    await s.pinChat('a', 's1', false);
    expect(s.pinnedChats('a')).toEqual(['s2']);
  });

  it('say a refusal and keep what was', async () => {
    const { s, api, failed } = store();
    vi.mocked(api.projectSetLook).mockResolvedValueOnce({
      status: 'error',
      error: { kind: 'invalidValue', message: 'no sign of a project' },
    });
    expect(await s.setLook('a', { glyph: 'logo', letters: null, color: null })).toBe(false);
    expect(failed).toHaveBeenCalledWith('no sign of a project');
    expect(s.of('a')).toEqual(meta());
    expect(await s.setLook('a', { glyph: 'gem', letters: null, color: null })).toBe(true);
    expect(s.of('a').look?.glyph).toBe('gem');
    // Back to the made one: nothing is kept.
    await s.setLook('a', null);
    expect(s.of('a')).toEqual(meta());
  });
});
