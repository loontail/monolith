// DEV ONLY. Projects and chats of the dev mocks (the sidebar), and the data API that lists
// them. Nothing here is real data; paths use placeholders.

import type {
  AccountMove_Serialize,
  ForkOrigin_Serialize,
  SessionListItem_Serialize,
} from '$lib/ipc/bindings';
import { kindName, num, obj, str } from '$lib/chat/events/read';
import type { LimitStop, ProjectItem, SessionListItem, SessionStatus } from '$lib/ipc/client';
import type { ProfileView, SessionEvent } from '$lib/runtime/types';
import { okData, type MockArea } from './registry';

const MINUTE = 60_000;

export const PROJECTS: ProjectItem[] = [
  { id: 'mockp1', name: 'monolith', path: 'C:\\src\\monolith', missing: false },
  { id: 'mockp2', name: 'loontail-launcher', path: 'C:\\src\\loontail-launcher', missing: false },
];

export interface MockChat {
  id: string;
  projectId: string;
  profileId: string;
  title: string;
  status: SessionStatus;
  minutesAgo: number;
  /** An app exit cut its turn (the startup pass); its status is `exited`. */
  interrupted?: boolean;
  /** A chat in a Monolith worktree (mocks/worktrees.ts). */
  worktreeId?: string;
  /** A bypass chat: opted in, its last pick Bypass permissions (mocks/bypass.ts). */
  bypass?: boolean;
  /** In the sidebar's Archived section (mocks/lifecycle.ts). */
  archived?: boolean;
  /** A branch: the chat it continues (mocks/branch.ts). */
  fork?: ForkOrigin_Serialize;
  /** Its moves to other accounts, the last one pending until a message follows (mocks/continue.ts). */
  moves?: AccountMove_Serialize[];
}

export const CHATS: MockChat[] = [
  {
    id: 'm1',
    projectId: 'mockp1',
    profileId: 'mockwork',
    title: 'Wire the PTY host into the session view',
    status: { state: 'idle' },
    minutesAgo: 2,
  },
  {
    id: 'm2',
    projectId: 'mockp1',
    profileId: 'mockwork',
    title: "Review the bridge plugin's hook responses",
    status: { state: 'idle' },
    minutesAgo: 6,
  },
  {
    id: 'm3',
    projectId: 'mockp1',
    profileId: 'mockhome',
    title: 'Sketch the Usage pane',
    status: { state: 'idle' },
    minutesAgo: 35,
  },
  {
    id: 'm4',
    projectId: 'mockp1',
    profileId: 'mockwork',
    title: 'Fix flaky store migration test',
    status: { state: 'exited' },
    minutesAgo: 90,
  },
  {
    id: 'm5',
    projectId: 'mockp1',
    profileId: 'mockwork',
    title: 'Profile sign-in flow research',
    status: { state: 'failed' },
    minutesAgo: 180,
  },
  {
    id: 'm6',
    projectId: 'mockp2',
    profileId: 'mockhome',
    title: 'Update the release checklist',
    status: { state: 'exited' },
    minutesAgo: 50,
  },
];

/**
 * As the core reads a chat's log for its row (monolith-store `list_sessions`): its latest prompt or
 * turn end, when that is a turn refused at a limit, with the turn's `limit`.
 */
export function limitStopOf(events: readonly SessionEvent[]): LimitStop | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    const kind = e ? kindName(e) : '';
    if (!e || !['userPrompt', 'turnCompleted', 'turnFailed'].includes(kind)) continue;
    const p = obj(e.payload);
    if (kind !== 'turnFailed' || p?.cause !== 'limit') return null;
    const limit = obj(p.limit);
    const at = num(limit?.resetsAt);
    const window = str(limit?.window);
    return { resetsAt: at !== null && at > 0 ? at : null, window: window || null };
  }
  return null;
}

export function listItem(
  chat: MockChat,
  views: readonly ProfileView[],
  now: number,
  projectPath: string | undefined,
  open = 0,
  limitStop: LimitStop | null = null,
): SessionListItem {
  const profile = views.find((v) => v.profile.id === chat.profileId)?.profile;
  return {
    session: {
      id: chat.id,
      providerId: 'claude',
      profileId: chat.profileId,
      projectId: chat.projectId,
      worktreeId: chat.worktreeId ?? null,
      // A Claude Code session id to copy; a placeholder, not a real one.
      vendorSessions: [
        {
          vendorSessionId: `00000000-0000-4000-8000-${chat.id.padStart(12, '0').slice(-12)}`,
          transcriptPath: null,
          startedAt: now - chat.minutesAgo * MINUTE,
        },
      ],
      title: chat.title,
      status: chat.status,
      parentSessionId: chat.fork?.parent ?? null,
      createdAt: now - chat.minutesAgo * MINUTE,
      archived: chat.archived === true,
      fork: chat.fork ?? null,
      moves: chat.moves ?? [],
    },
    projectPath: projectPath ?? '',
    profileLabel: profile?.label ?? '',
    profileColor: profile?.color ?? '#3d4450',
    lastEventAt: now - chat.minutesAgo * MINUTE,
    openInteractions: open,
    runningSubagents: 0,
    interrupted: chat.interrupted === true,
    bypass: chat.bypass === true,
    limitStop,
  };
}

/** What the core answers while its database is locked. */
const locked = () => ({
  status: 'error' as const,
  error: { kind: 'storage' as const, message: 'The database is locked' },
});

const MANY_PROJECTS = 60;
const MANY_CHATS = 2000;

/** The side bar at its limits: every project expanded, some chats of each at work or waiting. */
function many(): { projects: ProjectItem[]; chats: MockChat[] } {
  const projects = Array.from({ length: MANY_PROJECTS }, (_, i) => {
    const id = `many${i}`;
    return { id, name: `project-${i + 1}`, path: `C:\\src\\project-${i + 1}`, missing: i === 7 };
  });
  const chats = Array.from({ length: MANY_CHATS }, (_, i): MockChat => {
    const at = Math.floor(i / MANY_PROJECTS);
    return {
      id: `many-${i}`,
      projectId: `many${i % MANY_PROJECTS}`,
      profileId: i % 3 === 0 ? 'mockhome' : 'mockwork',
      title: `Chat ${i + 1} about a part of the project that has a long name`,
      status:
        at === 2
          ? { state: 'working' }
          : at === 20
            ? { state: 'blocked', kind: 'question' }
            : { state: 'idle' },
      minutesAgo: i,
    };
  });
  return { projects, chats };
}

/** The core's order: by folder, compared as on Windows (`path_key` of crates/monolith-store). */
function byFolder(projects: readonly ProjectItem[]): ProjectItem[] {
  const key = (p: ProjectItem) => p.path.replaceAll('/', '\\').toLowerCase();
  return [...projects].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}

export const sidebar: MockArea = {
  flags: {
    many: '60 projects with 2,000 chats besides the demo ones, every project expanded',
    'chats-slow': 'the chats never come',
    'lists-locked': 'the chats and projects cannot be read the first time',
    'reread-slow': 'every read of the chats after the first never answers',
    'projects-locked':
      'the projects cannot be read at the start nor when Settings › Projects reads them again',
  },
  init: (world) => {
    world.projects = world.flags.has('empty') ? [] : [...PROJECTS];
    world.chats = world.flags.has('empty')
      ? []
      : CHATS.map((c) => ({ ...c, status: { ...c.status } }) as MockChat);
    if (!world.flags.has('many')) return;
    const { projects, chats } = many();
    world.projects.push(...projects);
    world.chats.push(...chats);
  },
  api: (world) => {
    const refuses = new Set(world.flags.has('lists-locked') ? ['chats', 'projects'] : []);
    let projectsLocked = world.flags.has('projects-locked') ? 2 : 0;
    let reads = 0;
    return {
      listSessions: async () => {
        reads += 1;
        if (world.flags.has('chats-slow') || (world.flags.has('reread-slow') && reads > 1))
          return new Promise(() => {});
        if (refuses.delete('chats')) return locked();
        return okData(
          world.chats.map((c) =>
            listItem(
              c,
              world.views,
              world.now,
              world.project(c.projectId)?.path,
              world.sessions.get(c.id)?.cards.length ?? 0,
              limitStopOf(world.sessions.get(c.id)?.events ?? []),
            ),
          ) as SessionListItem_Serialize[],
        );
      },
      projectsList: async () => {
        if (projectsLocked > 0) {
          projectsLocked--;
          return locked();
        }
        return refuses.delete('projects') ? locked() : okData(byFolder(world.projects));
      },
    };
  },
};
