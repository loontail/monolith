// DEV ONLY. Settings, Projects in the dev mocks: the system's folder picker answers at once, and a
// project's folders, trust and removal are the world's. Paths use placeholders.

import type {
  ProjectPlace,
  ProjectItem,
  ProjectSettings,
  SessionStatus,
  TrustSummary,
} from '$lib/ipc/client';
import { okData, wait, type MockArea } from './registry';
import type { MockWorld } from './world';

const refused = (message: string) => ({
  status: 'error' as const,
  error: { kind: 'refused' as const, code: null, message },
});

const FOLDERS = ['C:\\src\\shared-protocol', 'D:\\datasets\\terminal-recordings'];
/** Folders beside the projects that are no project: one with files in it, and an empty one. */
const FULL = ['C:\\src\\launcher'];
const EMPTY = ['C:\\src\\harbor'];
const GRANTED = 'C:\\Users\\<user>\\Documents\\notes';

/** The states of a chat that its removal waits for (the core asks what a quit would lose). */
const RUNS: ReadonlySet<SessionStatus['state']> = new Set(['starting', 'working', 'blocked']);

/** What a project's page shows of its trust (mocks/trust.ts has the list of what it runs). */
function trustOf(world: MockWorld, id: string): TrustSummary {
  if (world.flags.has('trust-blocking'))
    return { state: 'blocked', reason: 'apiKeyHelper in .claude\\settings.json' };
  if (world.trusted.has(id)) return { state: 'trusted', reason: null };
  return { state: world.flags.has('trust-changed') ? 'changed' : 'untrusted', reason: null };
}

/** The world's projects by number: enough of them that their list scrolls. */
function many(): ProjectItem[] {
  return Array.from({ length: 24 }, (_, i) => {
    const name = `service-${String(i + 1).padStart(2, '0')}`;
    return { id: `many${i}`, name, path: `C:\\src\\services\\${name}`, missing: i % 9 === 4 };
  });
}

export const projects: MockArea = {
  flags: {
    'proj-missing': 'the first project’s folder was moved',
    'proj-many': 'two dozen more projects',
    'proj-folders': 'the projects have folders of their own, and one chat has one',
    'proj-untrusted': 'no project is trusted',
    'proj-refused': 'what is asked of a project’s folders, name, place or removal is refused',
    'proj-unread': 'a project’s trust cannot be read the first time',
    'proj-idle': 'no chat of loontail-launcher works',
    'proj-slow': 'a project’s trust is never read',
  },
  reference: (world) => {
    if (world.flags.has('proj-missing'))
      world.projects = world.projects.map((p, i) => (i === 0 ? { ...p, missing: true } : p));
    if (world.flags.has('proj-many')) world.projects = [...world.projects, ...many()];
    if (world.flags.has('proj-untrusted')) world.trusted.clear();
    if (world.flags.has('proj-idle'))
      world.chats = world.chats.map((c) =>
        c.projectId === 'loontail-launcher' ? { ...c, status: { state: 'idle' } } : c,
      );
  },
  api: (world) => {
    const folders = new Map<string, string[]>();
    const granted = world.flags.has('proj-folders');
    let unread = world.flags.has('proj-unread');
    if (granted) for (const p of world.projects) folders.set(p.id, [...FOLDERS]);
    const no = () => (world.flags.has('proj-refused') ? refused('Access is denied.') : null);
    const settings = (id: string): ProjectSettings => {
      const project = world.project(id);
      const chat = world.chats.find((c) => c.projectId === id);
      return {
        folders: folders.get(id) ?? [],
        chatFolders: granted && chat ? [{ sessionId: chat.id, title: chat.title, path: GRANTED }] : [],
        trust: project?.missing ? null : trustOf(world, id),
        missing: project?.missing ?? true,
      };
    };
    const running = (id: string) =>
      world.chats.filter((c) => c.projectId === id && RUNS.has(c.status.state)).length;
    const at = (parent: string, name: string) => `${parent.replace(/\\+$/u, '')}\\${name.trim()}`;
    /** Something with files in it is at `path`: a project's folder, or one beside them. */
    const full = (path: string) => FULL.includes(path) || world.projects.some((p) => p.path === path);
    const change = (id: string, patch: Partial<ProjectItem>): ProjectItem => {
      world.projects = world.projects.map((p) => (p.id === id ? { ...p, ...patch } : p));
      return world.project(id) as ProjectItem;
    };
    return {
      pickFolder: async () => okData('C:\\src\\picked'),
      projectAdd: async (path) => {
        const there = world.projects.find((p) => p.path === path);
        const added = there ?? { id: `mock${world.nextId()}`, name: 'picked', path, missing: false };
        if (!there) world.projects = [...world.projects, added];
        return okData(added);
      },
      // A folder of a name the world has in that place is taken; a clone takes an empty one.
      projectCreate: async (parent, name, empty) => {
        const path = at(parent, name);
        const there = world.projects.find((p) => p.path === path);
        const takes = empty && EMPTY.includes(path);
        if (world.flags.has('proj-refused') || (full(path) && !takes) || (EMPTY.includes(path) && !empty))
          return {
            status: 'error' as const,
            error: {
              kind: 'invalidValue' as const,
              message: empty
                ? `${name.trim()} in that folder is not an empty folder`
                : `there is already something named ${name.trim()} in that folder`,
            },
          };
        if (there) return okData(there);
        const made = { id: `mock${world.nextId()}`, name: name.trim(), path, missing: false };
        world.projects = [...world.projects, made];
        return okData(made);
      },
      projectPlace: async (parent, name) => {
        await wait(40);
        if (world.flags.has('proj-refused'))
          return {
            status: 'error' as const,
            error: {
              kind: 'invalidValue' as const,
              message: 'the folder does not exist or cannot be opened',
            },
          };
        const path = at(parent, name);
        if (EMPTY.includes(path) && !full(path)) return okData<ProjectPlace>({ kind: 'empty' });
        if (!full(path)) return okData<ProjectPlace>({ kind: 'free' });
        let n = 2;
        while (full(`${path}-${n}`)) n++;
        return okData<ProjectPlace>({ kind: 'taken', file: false, free: `${name.trim()}-${n}` });
      },
      projectRename: async (id, name) => {
        if (world.flags.has('proj-refused'))
          return { status: 'error' as const, error: { kind: 'storage' as const, message: 'disk full' } };
        return okData(change(id, { name }));
      },
      projectReveal: async () => okData(null),
      projectSettingsGet: async (id) => {
        if (world.flags.has('proj-slow')) return new Promise(() => {});
        if (unread) {
          unread = false;
          return refused('.claude\\settings.json is locked');
        }
        return okData(settings(id));
      },
      projectFolderAdd: async (id, path) => {
        const not = no();
        if (not) return not;
        folders.set(id, [...new Set([...(folders.get(id) ?? []), path])]);
        return okData(settings(id));
      },
      projectFolderRemove: async (id, path) => {
        const not = no();
        if (not) return not;
        folders.set(
          id,
          (folders.get(id) ?? []).filter((f) => f !== path),
        );
        return okData(settings(id));
      },
      projectRelocate: async (id, path) => {
        const not = no();
        if (not) return not;
        world.trusted.delete(id);
        return okData(change(id, { path, missing: false }));
      },
      projectRunning: async (id) => okData(running(id)),
      projectRemove: async (id) => {
        await wait(150);
        const not = no();
        if (not) return not;
        const n = running(id);
        if (n > 0)
          return {
            status: 'error' as const,
            error: {
              kind: 'refused' as const,
              code: 'chatsRunning',
              message: n === 1 ? 'a chat is running' : `${n} chats are running`,
            },
          };
        world.projects = world.projects.filter((p) => p.id !== id);
        world.chats = world.chats.filter((c) => c.projectId !== id);
        return okData(null);
      }, // A clone's project given up on: it has no chats, its folder goes with it.
      projectDiscard: async (id) => {
        world.projects = world.projects.filter((p) => p.id !== id);
        return okData(null);
      },
    };
  },
};
