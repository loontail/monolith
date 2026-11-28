// DEV ONLY. What the side bar keeps of each project in the dev mocks: its look, its pin and its
// pinned chats (app/project_meta.rs). With `ref` the picture's projects have the looks it draws.

import type { ProjectLookStored, ProjectMeta } from '$lib/ipc/client';
import { PROJECT_COLORS, PROJECT_GLYPHS } from '$lib/projects/look';
import { okData, type MockArea } from './registry';
import { ADMIN, ATLAS, BILLING, CHAT, LOONTAIL } from './reference';
import type { MockWorld } from './world';

const empty = (): ProjectMeta => ({ look: null, pin: null, chats: [] });

/** The looks, pins and pinned chats of the picture. */
function pictured(world: MockWorld): Map<string, ProjectMeta> {
  const look = (glyph: string, color: string): ProjectLookStored => ({ glyph, letters: null, color });
  const known = new Set(world.projects.map((p) => p.id));
  const metas = new Map<string, ProjectMeta>([
    [ATLAS, { look: look('map', '#4a7193'), pin: 0, chats: [CHAT.limit] }],
    [BILLING, { look: look('initial', '#b4552d'), pin: 1, chats: [] }],
    [LOONTAIL, { look: look('rocket', '#2f7d6b'), pin: null, chats: [] }],
    [ADMIN, { look: look('initial', '#6b7230'), pin: null, chats: [] }],
  ]);
  for (const id of metas.keys()) if (!known.has(id)) metas.delete(id);
  return metas;
}

const refused = (message: string) => ({
  status: 'error' as const,
  error: { kind: 'invalidValue' as const, message },
});
const missing = (what: string) => ({
  status: 'error' as const,
  error: { kind: 'notFound' as const, message: what },
});

export const projectMeta: MockArea = {
  flags: {
    'proj-pins': 'the first two projects are pinned to the top of the project switcher',
  },
  api: (world) => {
    const metas = world.flags.has('ref') ? pictured(world) : new Map<string, ProjectMeta>();
    if (world.flags.has('proj-pins'))
      world.projects
        .slice(0, 2)
        .forEach((p, pin) => metas.set(p.id, { ...(metas.get(p.id) ?? empty()), pin }));
    const kept = (id: string): ProjectMeta => metas.get(id) ?? empty();
    const put = (id: string, meta: ProjectMeta): ProjectMeta => {
      if (meta.look === null && meta.pin === null && meta.chats.length === 0) metas.delete(id);
      else metas.set(id, meta);
      return meta;
    };
    const all = () =>
      Object.fromEntries([...metas].filter(([id]) => world.project(id) !== undefined)) as Record<
        string,
        ProjectMeta
      >;
    return {
      projectMetas: async () => okData(all()),
      projectSetLook: async (id, look) => {
        if (!world.project(id)) return missing(`project ${id}`);
        if (look === null) return okData(put(id, { ...kept(id), look: null }));
        if (!(PROJECT_GLYPHS as readonly string[]).includes(look.glyph))
          return refused('no sign of a project');
        const color = look.color ?? null;
        if (color !== null && !PROJECT_COLORS.includes(color.toLowerCase()))
          return refused('no colour of a project');
        const letters = look.glyph === 'initial' && look.letters ? look.letters.trim().toUpperCase() : null;
        return okData(
          put(id, { ...kept(id), look: { glyph: look.glyph, letters, color: color?.toLowerCase() ?? null } }),
        );
      },
      projectSetPins: async (ids) => {
        const stranger = ids.find((id) => !world.project(id));
        if (stranger) return missing(`project ${stranger}`);
        for (const project of world.projects) {
          const at = ids.indexOf(project.id);
          put(project.id, { ...kept(project.id), pin: at < 0 ? null : at });
        }
        return okData(all());
      },
      projectPinChats: async (id, chats) => {
        if (!world.project(id)) return missing(`project ${id}`);
        const own = [...new Set(chats)];
        const stranger = own.find((chat) => world.chats.find((c) => c.id === chat)?.projectId !== id);
        if (stranger) return missing(`chat ${stranger} in project ${id}`);
        return okData(put(id, { ...kept(id), chats: own }));
      },
    };
  },
};
