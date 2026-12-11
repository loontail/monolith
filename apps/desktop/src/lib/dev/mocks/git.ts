// DEV ONLY. Git in the dev mocks: the repositories of the approved
// picture's first project in memory, with their commits, changes, refs and stashes. Operations change them,
// so every control works in pictures; Undo and Redo go through copies. Nothing runs git and nothing is
// read from a disk; names and paths are made up.
//
// With `ref` the project has one repository; `git-repos` adds five. The project billing-api has its own (`tabs`). The flags put it into each state.
// `git-error:<code>` lets every operation fail that way, `git-need:<kind>` lets the next one ask (a
// `resetHard` only a hard reset, as the core asks it), and
// `git-prs:<state>` says what the pull requests are like, `git-prompt:<passphrase|pin|host>` has SSH ask that for
// what reaches a remote, and `git-remotes:<state>` what Add a remote finds (dev/mocks/remotes.ts).

import { useGitApi } from '$lib/git/api';
import { bodyParts } from '$lib/git/trailers';
import { remoteApi } from './remotes';
import type {
  ChangeEntry,
  CommitView,
  ConflictView,
  DiffSource,
  FileDiff,
  FolderState,
  GitApi,
  GitEvent,
  GitOp,
  GraphRow,
  InProgress,
  LocalRef,
  OpAnswer,
  OpEvent,
  OpNeed,
  OpNote,
  OpResult,
  PrList,
  RangeView,
  RefsView,
  RemovalCheck,
  RemoteView,
  RepoDetail,
  RepoIdentity,
  RepoList,
  RepoView,
  StashRef,
  TagRef,
  Tip,
  WorktreeRef,
} from '$lib/git/api';
import { fakeGitApi, ok, refused } from '$lib/git/fake';
import { filesOf } from '$lib/git/picks';
import type { ProjectRepo } from '$lib/git-profiles/contract';
import { blameParts, MockFiles } from './gitFiles';
import { keepsAll } from '$lib/git/find';
import { filterCommits } from './gitFind';
import { ATLAS, BILLING } from './reference';
import { wait, type MockArea } from './registry';
import { slowly, type MockWorld } from './world';
import { GIT_HUNKS, repositoryProject } from './worktrees';

/** The size of a chunk's JSON from which the webview fetches it, after it is told of it (Tauri's). */
const LARGE_CHUNK = 8192;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const SAM = { name: 'Sam', email: 'sam@home.example' };
/** The author name of the user's Git profiles. */
const SAM_REED = 'Sam Reed';
// The hue of her made picture: her address hashes to blue (AUTHOR_HUES[8], 255°).
const KIM = { name: 'Kim', email: 'k.kim@work.example' };

/** A commit's id from a few letters: always the same one. */
const oid = (seed: string): string => {
  let out = '';
  let h = 0x811c9dc5;
  for (let i = 0; out.length < 40; i++) {
    for (const ch of `${seed}${i}`) h = Math.imul(h ^ (ch.codePointAt(0) ?? 0), 0x01000193) >>> 0;
    out += h.toString(16).padStart(8, '0');
  }
  return out.slice(0, 40);
};
const starting = (prefix: string, seed: string): string => prefix + oid(seed).slice(prefix.length);

/**
 * As the core reads a message's `Co-authored-by` trailers (git's own trailers of its last
 * paragraph, the key in any case): each once by e-mail, the author not.
 */
function coAuthorsOf(body: string, author: { email: string }): { name: string; email: string }[] {
  // Git's comment lines at the end are not read.
  const last =
    bodyParts(body)
      .text.trim()
      .split(/\n\s*\n/)
      .at(-1) ?? '';
  const out: { name: string; email: string }[] = [];
  for (const line of last.split('\n')) {
    const value = /^co-authored-by:\s*(.+)$/i.exec(line.trim())?.[1]?.trim();
    if (!value) continue;
    const named = /^(.*?)\s*<([^>]*)>$/.exec(value);
    const [name, email] = named ? [named[1] || named[2] || '', named[2] ?? ''] : [value, ''];
    const lower = email.toLowerCase();
    if (
      lower !== '' &&
      (lower === author.email.toLowerCase() || out.some((a) => a.email.toLowerCase() === lower))
    )
      continue;
    out.push({ name, email });
  }
  return out;
}

interface Commit {
  id: string;
  parents: string[];
  author: { name: string; email: string };
  at: number;
  subject: string;
  body: string;
  files: ChangeEntry[];
}

interface Stash {
  ref: StashRef;
  files: ChangeEntry[];
}

/** What of a repository an operation changes; Undo puts a copy back. */
interface Content {
  branch: string | null;
  head: string | null;
  commits: Commit[];
  locals: { name: string; oid: string; upstream: string | null; worktree: string | null }[];
  remotes: RemoteView[];
  remoteBranches: { remote: string; name: string; oid: string }[];
  tags: TagRef[];
  stashes: Stash[];
  worktrees: WorktreeRef[];
  files: ChangeEntry[];
  op: InProgress | null;
  pending: string | null;
  /** Commits of the upstream the branch does not have. */
  behind: number;
  /** The branches checked out last, newest first, as HEAD's reflog would say. */
  checkouts?: string[];
}

/** HEAD's branch moves to `name`: it is the one checked out last, the one it left before it. */
function checkedOut(c: Content, name: string): void {
  const left = c.branch;
  c.checkouts = [...new Set([name, ...(left === null ? [] : [left]), ...(c.checkouts ?? [])])];
}

interface Step {
  kind: string;
  label: string;
  before: Content;
}

interface Repo {
  view: RepoView;
  identity: RepoIdentity;
  content: Content;
  undo: Step[];
  redo: Step[];
  fetchedAt: number | null;
  prs: PrList;
}

const change = (
  path: string,
  letter: string,
  added: number | null,
  removed: number | null,
  over: Partial<ChangeEntry> = {},
): ChangeEntry => ({
  path,
  from: null,
  group: 'unstaged',
  letter,
  untracked: false,
  folder: false,
  added,
  removed,
  binary: false,
  submodule: null,
  conflict: null,
  ...over,
});

/** Who commits in a repository: a profile of the Git profiles mock (gitProfiles.ts), or Git's own. */
const identity = (
  name: string,
  email: string,
  profileId: string | null,
  signIn: string | null = null,
): RepoIdentity => ({
  profileId,
  source: profileId ? 'assigned' : 'own',
  name,
  email,
  signing: false,
  drift: null,
  driftDetail: null,
  remote: null,
  signIn: signIn === null ? null : { hostName: signIn, address: 'gitlab.work.example', kind: 'gitlab' },
});

/** Personal's GitHub, connected: it lists the pull requests of atlas. */
const PERSONAL_GITHUB = 'h-personal-github';

/** A remote on GitHub; with the host of the repository's profile there when it is connected. */
const remote = (name: string, path: string, hostId: string | null = null): RemoteView => ({
  name,
  address: `https://github.com/${path}.git`,
  pushAddress: null,
  host: 'github.com',
  kind: 'github',
  hostId,
  web: `https://github.com/${path}`,
});

// ---- The picture's repositories ----

/** [subject, parents, author, minutes ago, id's beginning] */
type Row = readonly [string, readonly number[], typeof SAM, number, string?];

const ATLAS_ROWS: readonly Row[] = [
  ['Clamp terminal resize to the runtime limits', [2], SAM, 12, '9f31c0a'],
  ['Add a resize test', [5], SAM, 60, '4be2d17'],
  ['Stage by hunk in the Git panel', [4], KIM, 70],
  ['Commit box keeps the draft', [6], KIM, 125],
  ['Merge task/portability', [7, 8], SAM, 130],
  ['Discover repositories in subfolders', [9], KIM, 185],
  ['Renumber the viewer ADR', [9], SAM, 190],
  ['Portability audit and plan', [10], KIM, 245],
  ['Status after the merge', [10], SAM, 305],
  ['One hash function everywhere', [11], SAM, 365],
  ['Sandbox the viewer frames', [12], SAM, 485],
  ['Merge task/usage-ring', [13, 14], SAM, 545],
  ['Read on the async pool', [15], SAM, 605],
  ['Usage ring popover', [15], KIM, 665],
  ['Rename symbols through the language server', [16], SAM, 1500],
  ['Skills in the slash menu', [17], SAM, 1560],
  ['Accounts per chat', [], SAM, 1620],
];
const BILLING_ROWS: readonly Row[] = [
  ['Round half to even', [2], KIM, 20],
  ['Failing cases for rounding', [3], KIM, 41],
  ['Release 1.8.0', [4], SAM, 2 * 1440 + 10],
  ['Currency table', [5], SAM, 3 * 1440 + 10],
  ['Split invoice lines', [], SAM, 4 * 1440 + 10],
];

function commitsOf(rows: readonly Row[], seed: string, now: number): Commit[] {
  const ids = rows.map(([subject, , , , prefix]) => starting(prefix ?? '', `${seed} ${subject}`));
  return rows.map(([subject, parents, author, minutes], i) => ({
    id: ids[i] ?? '',
    parents: parents.map((p) => ids[p - 1] ?? ''),
    author,
    at: now - minutes * MINUTE,
    subject,
    body: '',
    files: [change('src/lib.rs', 'M', 12, 4, { group: 'staged' })],
  }));
}

const CLAMP_FILES = (): ChangeEntry[] => [
  change('crates/runtime/src/session.rs', 'M', 42, 7),
  change('crates/runtime/tests/resize.rs', 'A', 31, 0, { untracked: true }),
  change('crates/pty/src/lib.rs', 'M', 10, 1),
];

const pull = (number: number, title: string, state: PrList['items'][number]['state']) => ({
  number,
  title,
  url: `https://github.com/sreed/atlas/pull/${number}`,
  author: 'sreed',
  state,
  branch: 'task/git-hunks',
  sameRepository: true,
  remote: 'origin',
  second: false,
  canCheckOut: true,
  updated: 0,
});

const NO_PRS: PrList = { state: { kind: 'none' }, label: 'pullRequests', hostId: null, items: [] };

/** The picture a connected host gives of Sam: a head and shoulders on a colour, drawn here. */
const SAM_PICTURE = `data:image/svg+xml;base64,${btoa(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">' +
    '<rect width="64" height="64" fill="#3d6b8f"/>' +
    '<path d="M8 64c2-15 12-22 24-22s22 7 24 22z" fill="#e3e9ee"/>' +
    '<circle cx="32" cy="27" r="12" fill="#e9bf98"/>' +
    '<path d="M19 26c0-10 6-15 13-15s13 5 13 14c-4-4-8-5-13-5s-9 2-13 6z" fill="#4a2f1e"/>' +
    '</svg>',
)}`;

const viewOf = (over: Partial<RepoView> & Pick<RepoView, 'id' | 'name' | 'path'>): RepoView => ({
  key: `${over.path.toLowerCase()}\\.git`,
  rel: '',
  kind: 'nested',
  parent: null,
  worktree: null,
  identity: null,
  brief: null,
  head: null,
  problem: null,
  ...over,
});

const worktreeRef = (
  name: string,
  branch: string,
  at: string,
  over: Partial<WorktreeRef> = {},
): WorktreeRef => ({
  path: `C:\\src\\atlas-worktrees\\${name}`,
  name,
  branch,
  oid: at,
  main: false,
  shown: false,
  locked: false,
  missing: false,
  origin: 'external',
  repo: `wt-${name}`,
  worktreeId: null,
  chats: [],
  ...over,
});

/**
 * The merge of the usage ring as an agent's is written: its subject names the worktree's branch, gone
 * since, and says what it brought; its files are many.
 */
function agentMerge(repo: Repo): void {
  const merge = repo.content.commits.find((c) => c.subject === 'Merge task/usage-ring');
  if (!merge) return;
  merge.subject =
    "Merge branch 'worktree-agent-5f3c9e21b7d04a86': Usage ring popover, tokens by model, a reset timer in the side bar and the Context panel’s Usage page";
  merge.files = [
    change('apps/desktop/src/lib/usage/ring.svelte', 'M', 84, 12),
    change('crates/runtime/src/session.rs', 'M', 11, 6),
    change('crates/runtime/src/lifecycle.rs', 'M', 8, 20),
    change('crates/runtime/src/usage/meter.rs', 'A', 140, 0),
    change('crates/runtime/src/usage/tokens.rs', 'D', 0, 81),
    change('apps/desktop/src/lib/usage/models.ts', 'M', 9, 52),
    change('apps/desktop/src/lib/shell/SideBar.svelte', 'M', 16, 15),
    change('crates/runtime/src/usage/reset.rs', 'M', 1, 2),
    change('apps/desktop/src/lib/context/UsagePage.svelte', 'M', 11, 53),
    change('crates/runtime/Cargo.toml', 'M', 1, 1),
    change('docs/usage.md', 'A', 64, 0),
    change('apps/desktop/src/lib/usage/store.ts', 'M', 22, 9),
    change('crates/runtime/src/events.rs', 'M', 30, 4),
    change('scripts/check.ps1', 'M', 3, 1),
  ].map((f) => ({ ...f, group: 'staged' as const }));
}

/** A repository of a team that never deletes a branch: long lists in every tile of the refs. */
function manyRefs(repo: Repo): void {
  const c = repo.content;
  const oidAt = (i: number) => c.commits[i % c.commits.length]?.id ?? '';
  const areas = ['ai', 'as', 'bp', 'br', 'ch', 'ct', 'ds', 'fe', 'gt', 'ux'];
  const name = (i: number) => `task/${areas[i % areas.length]}-${Math.floor(i / areas.length) + 1}`;
  c.locals = [
    ...c.locals,
    ...Array.from({ length: 150 }, (_, i) => ({
      name: name(i),
      oid: oidAt(i),
      upstream: null,
      // The first 16 are checked out in worktrees of their own (below).
      worktree: i < 16 ? `C:\\src\\atlas-worktrees\\review-${i + 1}` : null,
    })),
  ];
  c.remoteBranches = [
    ...c.remoteBranches,
    ...Array.from({ length: 300 }, (_, i) => ({ remote: 'origin', name: name(i), oid: oidAt(i + 3) })),
  ];
  c.worktrees = [
    ...c.worktrees,
    ...Array.from({ length: 16 }, (_, i) => worktreeRef(`review-${i + 1}`, name(i), oidAt(i))),
  ];
  c.tags = [
    ...c.tags,
    ...Array.from({ length: 400 }, (_, i) => ({
      name: `v0.3.${i}`,
      oid: oidAt(i + 5),
      annotated: i % 3 === 0,
      at: null,
    })),
  ];
}

function atlas(now: number): Repo {
  const commits = commitsOf(ATLAS_ROWS, 'atlas', now);
  const at = (n: number) => commits[n - 1]?.id ?? '';
  const [first] = commits;
  if (first) {
    first.body = `Sizes go through one clamp, the last one is kept for a replay.\n\nCo-authored-by: ${KIM.name} <${KIM.email}>`;
    first.files = CLAMP_FILES().map((f) => ({ ...f, group: 'staged', untracked: false }));
  }
  // A commit of two people besides its author, over many folders: what the files' tree is for.
  const audit = commits.find((c) => c.subject === 'Portability audit and plan');
  if (audit) {
    audit.body = [
      'Every call to the OS goes through the files the code map names; the rest asks them.',
      [
        'The audit went through every crate and the shell:',
        '- the PTY takes ConPTY on Windows and openpty elsewhere;',
        '- the adapter builds its environment from the login shell on macOS;',
        '- the scripts run under Node, one implementation for both systems.',
      ].join('\n'),
      `Co-authored-by: Lee Park <lee@work.example>\nCo-authored-by: ${SAM_REED} <${SAM.email}>`,
    ].join('\n\n');
    audit.files = [
      change('Cargo.toml', 'M', 1, 0),
      change('apps/desktop/src-tauri/src/platform/mod.rs', 'M', 18, 4),
      change('apps/desktop/src-tauri/src/platform/windows.rs', 'R', 6, 2, {
        from: 'apps/desktop/src-tauri/src/platform.rs',
      }),
      change('crates/adapter/src/env.rs', 'M', 9, 3),
      change('crates/pty/src/conpty.rs', 'M', 12, 5),
      change('crates/pty/src/unix.rs', 'A', 40, 0),
      change('crates/pty/src/win.rs', 'D', 0, 27),
      change('docs/portability/plan.md', 'A', 64, 0),
      change('scripts/check.ps1', 'M', 3, 1),
    ].map((f) => ({ ...f, group: 'staged' as const }));
  }
  // A body wrapped at 72 columns, as git's editor leaves it: a paragraph, a list whose items wrap
  // under their words, a numbered list, a fenced command and a reference, which flow at any width.
  const status = commits.find((c) => c.subject === 'Status after the merge');
  if (status)
    status.body = [
      'After the merge of the portability work the status line said nothing of',
      'what had changed under it, so a user who came back to a chat could not',
      'tell whether the runtime was the one they left. It now names the branch,',
      "the runtime and the shell it found, and it ends 8 px over the pane's",
      'foot (--head-room) as every other strip does.',
      '',
      'What it reads:',
      '- the status line reads the branch from the worktree the chat stands in,',
      "  not from the project's main checkout, which may be on another branch;",
      "- the runtime's version comes from the process itself, asked once at",
      '  start and kept until it is replaced;',
      "- the shell is the login shell's on macOS and the user block's on",
      '  Windows.',
      '',
      'To check it by hand:',
      '1. Open a chat in a worktree.',
      '2. Switch the main checkout to another branch.',
      "3. See that the status line still names the worktree's branch.",
      '',
      '```',
      'node scripts/check.mjs --only cargo-test,js-test',
      'pnpm -C apps/desktop test status',
      '```',
      '',
      'Refs #412',
    ].join('\n');
  // A commit of 40 files in deep folders: its files' section reaches the island's foot and scrolls.
  const hashes = commits.find((c) => c.subject === 'One hash function everywhere');
  if (hashes) {
    const places = [
      'crates/store/src',
      'crates/adapter-claude/src/session',
      'apps/desktop/src-tauri/src/commands',
      'apps/desktop/src/lib/components/chat/dock',
      'crates/workspace/src/index',
    ];
    hashes.files = Array.from({ length: 40 }, (_, i) =>
      change(
        `${places[i % places.length]}/hash_${String(i + 1).padStart(2, '0')}.rs`,
        i % 9 === 0 ? 'A' : 'M',
        3 + (i % 7),
        i % 4,
        {
          group: 'staged',
        },
      ),
    );
  }
  // A merge committed as git prepared it after its conflicts: the paths as comments, after the trailer.
  const merge = commits.find((c) => c.subject === 'Merge task/portability');
  if (merge) {
    merge.body = [
      `Co-Authored-By: ${KIM.name} <${KIM.email}>`,
      '',
      '# Conflicts:',
      '#\tCargo.toml',
      '#\tapps/desktop/src-tauri/src/platform/mod.rs',
      '#\tcrates/adapter/src/env.rs',
      '#\tcrates/pty/src/conpty.rs',
      '#\tdocs/portability/plan.md',
      '#\tscripts/check.ps1',
    ].join('\n');
  }
  const local = (
    name: string,
    n: number,
    upstream: string | null = null,
    worktree: string | null = null,
  ) => ({
    name,
    oid: at(n),
    upstream,
    worktree,
  });
  return {
    view: viewOf({ id: 'atlas', name: 'atlas', path: 'C:\\src\\atlas', kind: 'root' }),
    identity: identity(SAM_REED, SAM.email, 'personal'),
    content: {
      branch: 'main',
      head: at(1),
      commits,
      locals: [
        local('main', 1, 'origin/main'),
        local('task/git-hunks', 3),
        local('task/portability', 8),
        local('task/usage-ring', 14, 'origin/task/usage-ring'),
      ],
      remotes: [remote('origin', 'sreed/atlas', PERSONAL_GITHUB)],
      remoteBranches: [
        { remote: 'origin', name: 'main', oid: at(5) },
        { remote: 'origin', name: 'task/usage-ring', oid: at(14) },
      ],
      tags: [{ name: 'v0.4.0', oid: at(10), annotated: true, at: now - 6 * HOUR }],
      stashes: [
        {
          ref: {
            index: 0,
            oid: oid('stash'),
            message: 'WIP on main',
            branch: 'main',
            at: now - 2 * HOUR,
            base: at(2),
          },
          files: [change('scripts/check.ps1', 'M', 3, 1, { group: 'staged' })],
        },
      ],
      worktrees: [
        worktreeRef('git-hunks', 'task/git-hunks', at(3)),
        worktreeRef('portability', 'task/portability', at(8)),
      ],
      files: [...CLAMP_FILES(), change('README.md', 'M', 2, 2, { group: 'staged' })],
      op: null,
      pending: null,
      behind: 0,
      checkouts: ['main', 'task/usage-ring', 'task/git-hunks', 'task/portability'],
    },
    undo: [],
    redo: [],
    fetchedAt: now - HOUR,
    prs: {
      state: { kind: 'ok' },
      label: 'pullRequests',
      hostId: null,
      items: [pull(57, 'Git hunks', 'review'), pull(55, 'Usage ring', 'approved')],
    },
  };
}

/** A repository with a history like another's, and nothing to do. */
function plain(now: number, over: Partial<RepoView> & Pick<RepoView, 'id' | 'name' | 'path'>): Repo {
  const base = atlas(now);
  const head = base.content.commits[0]?.id ?? '';
  return {
    ...base,
    view: viewOf(over),
    content: {
      ...base.content,
      files: [],
      remoteBranches: base.content.remoteBranches.map((b) => (b.name === 'main' ? { ...b, oid: head } : b)),
    },
  };
}

function billing(now: number): Repo {
  const commits = commitsOf(BILLING_ROWS, 'billing', now);
  const at = (n: number) => commits[n - 1]?.id ?? '';
  return {
    view: viewOf({
      id: 'billing',
      name: 'billing-sdk',
      path: 'C:\\src\\atlas\\libs\\billing-sdk',
      rel: 'libs/billing-sdk',
    }),
    identity: identity(SAM_REED, 's.reed@work.example', 'work'),
    content: {
      branch: 'fix/rounding',
      head: at(1),
      commits,
      locals: [
        { name: 'fix/rounding', oid: at(1), upstream: null, worktree: null },
        { name: 'main', oid: at(3), upstream: 'origin/main', worktree: null },
      ],
      remotes: [remote('origin', 'work/billing-sdk')],
      remoteBranches: [{ remote: 'origin', name: 'main', oid: at(3) }],
      tags: [],
      stashes: [],
      worktrees: [],
      files: [change('src/round.ts', 'M', 9, 3)],
      op: null,
      pending: null,
      behind: 0,
    },
    undo: [],
    redo: [],
    fetchedAt: now - HOUR,
    prs: NO_PRS,
  };
}

/**
 * The repository of the picture's project billing-api (`tabs`): the history of billing-sdk at its own
 * root, with Undo and Redo ready as the picture draws them.
 */
function ledger(now: number): Repo {
  const repo = billing(now);
  repo.view = viewOf({ id: 'billing-api', name: 'billing-api', path: 'C:\\work\\billing-api', kind: 'root' });
  repo.view.identity = repo.identity;
  repo.content.remotes = [remote('origin', 'work/billing-api')];
  repo.undo.push({ kind: 'commit', label: 'Round half to even', before: structuredClone(repo.content) });
  repo.redo.push({ kind: 'discard', label: 'src/round.ts', before: structuredClone(repo.content) });
  return repo;
}

function others(now: number): Repo[] {
  const sub = (id: string, name: string, rel: string) =>
    plain(now, { id, name, path: `C:\\src\\atlas\\${rel.replaceAll('/', '\\')}`, rel });
  const web = sub('web', 'web', 'apps/web');
  web.content.files = [change('src/app.ts', 'M', 4, 2)];
  const proto = sub('proto', 'proto', 'proto');
  proto.view.kind = 'submodule';
  proto.content.branch = null;
  proto.content.tags = [{ name: 'v2.3.1', oid: proto.content.head ?? '', annotated: false, at: now - DAY }];
  const infra = sub('infra', 'infra', 'infra');
  infra.identity = identity(SAM_REED, 's.reed@work.example', 'work', 'GitLab');
  infra.view.identity = infra.identity;
  return [web, billing(now), sub('docs', 'docs-site', 'docs-site'), proto, infra];
}

// ---- The states ----

/** Names as long as a company's: two repositories', and the branch billing-sdk is on. */
function longNames(repos: Repo[]): void {
  const branch = '10313-sitemap-index-alerts';
  for (const repo of repos) {
    if (repo.view.id === 'docs') repo.view = { ...repo.view, name: 'hermes-infrastructure-archived' };
    if (repo.view.id !== 'billing') continue;
    repo.view = { ...repo.view, name: 'tenants-service-api' };
    repo.content.locals = repo.content.locals.map((b) =>
      b.name === 'fix/rounding' ? { ...b, name: branch } : b,
    );
    repo.content.branch = branch;
  }
}

function staged(repo: Repo): void {
  repo.content.files = repo.content.files.map((f) => ({ ...f, group: 'staged', untracked: false }));
}

/** A merge with five files in conflict: three with markers, a picture, and one deleted on one side. */
function conflict(repo: Repo): void {
  const both = { group: 'conflict' as const, conflict: 'bothChanged' as const };
  repo.content.files = [
    change('README.md', '!', null, null, both),
    change('assets/logo.png', '!', null, null, { ...both, binary: true }),
    change('crates/runtime/src/lifecycle.rs', '!', null, null, both),
    change('crates/runtime/src/session.rs', '!', null, null, both),
    change('docs/adr/0030.md', '!', null, null, { group: 'conflict', conflict: 'deletedByThem' }),
    change('crates/pty/src/lib.rs', 'M', 10, 1, { group: 'staged' }),
  ];
  repo.content.op = { kind: 'merge', from: 'task/git-hunks', squash: false };
  repo.content.pending = "Merge branch 'task/git-hunks'";
}

/**
 * A large app's changes: 349 files not staged and 5 staged, every eleventh new; one of each group
 * with a long name deep in its folders.
 */
function splitFiles(): ChangeEntry[] {
  const DEEP = 'apps/storefront/src/features/billing/components/invoices/details/line-items';
  const files = Array.from({ length: 349 }, (_, i) =>
    change(
      `apps/storefront/src/screens/screen_${String(i).padStart(3, '0')}.tsx`,
      i % 11 === 0 ? 'A' : 'M',
      i % 30,
      i % 9,
      {
        untracked: i % 11 === 0,
      },
    ),
  );
  files.splice(2, 1, change(`${DEEP}/InvoiceLineItemDiscountBreakdownTooltipContent.tsx`, 'M', 48, 12));
  const staged = [
    'package.json',
    'pnpm-lock.yaml',
    'apps/storefront/src/app.tsx',
    'apps/storefront/src/routes.ts',
  ].map((path, i) => change(path, 'M', 4 + i, i, { group: 'staged' }));
  return [
    ...files,
    ...staged,
    change(`${DEEP}/InvoiceLineItemDiscountBreakdownTooltip.test.tsx`, 'A', 120, 0, { group: 'staged' }),
  ];
}

function rebase(repo: Repo): void {
  conflict(repo);
  repo.content.op = {
    kind: 'rebase',
    branch: 'task/git-hunks',
    onto: 'main',
    step: 2,
    total: 3,
    subject: 'Commit box keeps the draft',
    conflicts: true,
    id: oid('atlas the rebased draft'),
  };
  repo.content.pending = 'Commit box keeps the draft';
}

/** An octopus merge of `branches` branches of three commits each, all made on one commit. */
/** A stash made on a commit no branch, tag or HEAD has any more, among the atlas' older ones. */
function orphanStash(repo: Repo, now: number): void {
  const c = repo.content;
  const after = c.commits.findIndex((x) => x.subject === 'Discover repositories in subfolders');
  const parent = c.commits.find((x) => x.subject === 'Status after the merge');
  if (after < 0 || !parent) return;
  const gone: Commit = {
    id: oid('atlas a deleted spike'),
    parents: [parent.id],
    author: KIM,
    at: now - 188 * MINUTE,
    subject: 'Spike the old renderer',
    body: '',
    files: [change('src/render.rs', 'M', 30, 2, { group: 'staged' })],
  };
  c.commits.splice(after + 1, 0, gone);
  c.stashes.push({
    ref: {
      index: c.stashes.length,
      oid: oid('stash on the spike'),
      message: 'WIP on spike/renderer',
      branch: 'spike/renderer',
      at: now - 187 * MINUTE,
      base: gone.id,
    },
    files: [change('src/render.rs', 'M', 4, 1)],
  });
}

function octopus(now: number, branches: number): Commit[] {
  const id = (b: number, n: number) => oid(`octopus ${b} ${n}`);
  const base = oid('octopus base');
  const top: Commit = {
    id: oid('octopus'),
    parents: [id(0, 0), ...Array.from({ length: branches }, (_, b) => id(b + 1, 0))],
    author: SAM,
    at: now - 5 * MINUTE,
    subject: `Merge ${branches} branches`,
    body: '',
    files: [],
  };
  const rows: Commit[] = [top];
  for (let n = 0; n < 3; n++)
    for (let b = 0; b <= branches; b++)
      rows.push({
        id: id(b, n),
        parents: [n < 2 ? id(b, n + 1) : base],
        author: b % 2 === 0 ? SAM : KIM,
        at: now - (10 + n * 60 + b) * MINUTE,
        subject: b === 0 ? `Main step ${n + 1}` : `Branch ${b}: step ${3 - n}`,
        body: '',
        files: [change('src/lib.rs', 'M', 1, 1, { group: 'staged' })],
      });
  rows.push({
    id: base,
    parents: [],
    author: SAM,
    at: now - 400 * MINUTE,
    subject: 'Start',
    body: '',
    files: [],
  });
  return rows;
}

const big = (now: number, count: number): Commit[] =>
  Array.from({ length: count }, (_, i) => {
    const merge = i % 9 === 4 && i + 6 < count;
    const parents = i + 1 < count ? [oid(`big ${i + 1}`), ...(merge ? [oid(`big ${i + 6}`)] : [])] : [];
    return {
      id: oid(`big ${i}`),
      parents,
      author: i % 3 === 0 ? KIM : SAM,
      at: now - i * 7 * MINUTE,
      subject: merge ? `Merge change ${i + 6}` : `Change ${i}: adjust the runtime and its tests`,
      body: '',
      files: [change('src/lib.rs', 'M', 1, 1, { group: 'staged' })],
    };
  });

/**
 * The days back from today without a commit in the last eight weeks, as Find's calendar was drawn
 * on Tue Nov 24, 2026: Oct 3, 4, 7, 9 to 18, 24, 31, Nov 1, 5, 7, 8, 15, 17 and 22.
 */
const QUIET = new Set([52, 51, 48, 46, 45, 44, 43, 42, 41, 40, 39, 38, 37, 31, 24, 23, 19, 17, 16, 9, 7, 2]);
const VERBS = ['Tidy', 'Fix', 'Test', 'Speed up', 'Document', 'Rename', 'Split', 'Guard', 'Cache', 'Measure'];
const THINGS = [
  'the session store',
  'the terminal resize',
  'the graph lanes',
  'the commit box',
  'the file tree',
  'the settings page',
  'the bridge events',
  'the usage ring',
  'the diff view',
  'the language servers',
  'the worktree list',
  'the chat journal',
  'the Find strip',
  'the profile picker',
];
const LEE = { name: 'Lee Park', email: 'lee@work.example' };

/**
 * The atlas' history before its first day here, back 32 months: on most working days some commits
 * of Sam, Kim and Lee, at the weekends few, a summer's and a winter's weeks without any, and the
 * last eight weeks as the calendar of Find was drawn. Always the same for the same day.
 */
function longHistory(repo: Repo, now: number): void {
  let seed = 0x2f6e2b1;
  const random = () => {
    seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0;
    return seed / 2 ** 32;
  };
  const today = new Date(now);
  const day = (back: number) =>
    new Date(today.getFullYear(), today.getMonth(), today.getDate() - back).getTime();
  const oldest = Math.round(
    (day(0) - new Date(today.getFullYear(), today.getMonth() - 32, 1).getTime()) / DAY,
  );
  const older: Commit[] = [];
  for (let back = 2; back <= oldest; back++) {
    const start = day(back);
    const weekend = [0, 6].includes(new Date(start).getDay());
    const busy =
      back <= 54
        ? !QUIET.has(back)
        : !(back >= 470 && back <= 490) && !(back >= 330 && back <= 338) && random() < (weekend ? 0.15 : 0.8);
    if (!busy) continue;
    const count = 1 + Math.floor(random() * 5);
    const hours = Array.from({ length: count }, () => 9 + random() * 10).sort((a, b) => b - a);
    for (const hour of hours) {
      const who = random();
      const i = older.length;
      older.push({
        id: oid(`atlas history ${i}`),
        parents: [],
        author: who < 0.55 ? SAM : who < 0.9 ? KIM : LEE,
        at: start + Math.floor(hour * HOUR),
        subject: `${VERBS[Math.floor(random() * VERBS.length)]} ${THINGS[Math.floor(random() * THINGS.length)]}`,
        body: '',
        files: [change('src/lib.rs', 'M', 1 + (i % 9), i % 4, { group: 'staged' })],
      });
    }
  }
  older.forEach((c, i) => {
    const parent = older[i + 1];
    c.parents = parent ? [parent.id] : [];
  });
  const root = repo.content.commits.at(-1);
  if (root && older[0]) root.parents = [older[0].id];
  repo.content.commits.push(...older);
}

/**
 * Values of `git-error:<code>`, `git-need:<kind>`, `git-prs:<state>`, `git-prompt:<kind>` and
 * `git-history-ms:<ms>`, per load.
 */
export const gitMockValues = { error: '', need: '', prs: '', prompt: '', remotes: '', historyMs: 30 };

/** The operations that reach a remote, where SSH may ask something. */
const NETWORK: readonly GitOp['op'][] = ['fetch', 'pull', 'push', 'forcePush', 'remoteCreate'];
/** What the index takes at once (`git-slow` leaves them quick). */
const STAGING: readonly GitOp['op'][] = [
  'stage',
  'stageAll',
  'stageLines',
  'unstage',
  'unstageAll',
  'unstageLines',
];

type Said = Extract<OpEvent, { kind: 'progress' }>;
const at = (phase: string, percent: number): Said => ({ kind: 'progress', phase, percent, line: null });
const said = (line: string): Said => ({ kind: 'progress', phase: null, percent: null, line });
/** What git prints on stderr while it pushes, as the core reads it (`progress.rs`). */
const PUSHING: readonly Said[] = [
  said('Enumerating objects: 31, done.'),
  at('Counting objects', 100),
  said('Delta compression using up to 16 threads'),
  at('Compressing objects', 100),
  at('Writing objects', 100),
  said('Total 18 (delta 11), reused 0 (delta 0), pack-reused 0'),
  at('Resolving deltas', 87),
];
/** … while it fetches. */
const FETCHING: readonly Said[] = [
  said('remote: Enumerating objects: 52, done.'),
  at('Counting objects', 100),
  at('Compressing objects', 100),
  at('Receiving objects', 45),
];
/** What an operation that goes on until it is cancelled (`git-running`) has said by then. */
function progressOf(op: GitOp): readonly Said[] {
  switch (op.op) {
    case 'push':
    case 'forcePush':
    case 'tagPush':
    case 'branchPush':
      return PUSHING;
    case 'fetch':
    case 'pull':
    case 'branchPull':
    case 'prune':
    case 'download':
    case 'submoduleUpdate':
      return FETCHING;
    case 'rebase':
    case 'squash':
      // `Rebasing (2/3)`.
      return [at('Rebasing', 66)];
    case 'switch':
    case 'reset':
      return [at('Updating files', 30)];
    default:
      return [];
  }
}

/** A picture, by its name. */
const IMAGE = /\.(png|jpe?g|gif|webp|svg)$/iu;

/** The repositories of the running mock, for the Git profiles mock: who commits in each. */
let running: MockGit | null = null;

export function mockRepoIdentity(repoId: string): RepoIdentity | null {
  return running?.find(repoId)?.identity ?? null;
}

/** A profile was picked: the repository's settings changed, and the views hear of it. */
export function setMockRepoIdentity(repoId: string, next: RepoIdentity): boolean {
  return running?.setIdentity(repoId, next) ?? false;
}

/** A project's repositories as `git_project_identities` lists them (Settings › Projects). */
export function mockProjectRepos(projectId: string): ProjectRepo[] {
  return running?.projectRepos(projectId) ?? [];
}

class MockGit {
  /** The repositories of the picture's first project; the flags put it into each state. */
  readonly repos: Repo[];
  /** Those of the picture's other projects that have one, as the picture draws them. */
  readonly elsewhere: ReadonlyMap<string, Repo[]>;
  readonly files: MockFiles;
  readonly #world: MockWorld;
  readonly #now: number;
  #folder: FolderState;
  /** The folder is no repository, and holds its repositories in subfolders (`git-nested`). */
  #nested = false;
  /** Folders of another Windows user the user let Monolith's git work in. */
  #trusted: string[] = [];
  #channels = new Map<number, (event: GitEvent) => void>();
  #watch = 0;
  #op = 0;
  #running = new Map<number, (result: 'cancelled') => void>();
  /** What SSH asks, waiting for the dialog's answer. */
  #asking = new Map<number, (answer: string | null) => void>();
  #prompt = 0;
  #outputs = new Map<number, string>();
  /** `git-graph-cut` cut its page off. */
  #cut = false;
  /** What the operation that runs leaves to say, as the core's note. */
  #said: OpNote | null = null;

  constructor(world: MockWorld) {
    this.#world = world;
    this.#now = world.now;
    this.#folder = { state: 'ok' };
    this.files = new MockFiles(world.flags);
    const main = atlas(this.#now);
    const on = (flag: string) => world.flags.has(flag);
    if (on('git-repos')) this.repos = [main, ...others(this.#now)];
    else this.repos = [main];
    if (on('git-long-names')) longNames(this.repos);
    if (on('git-nested') || on('git-nested=one')) {
      // The atlas' history and changes in a subfolder; with several, the others beside it, and no
      // submodule: there is no repository around them.
      this.#nested = true;
      main.view = viewOf({ id: 'core', name: 'core', path: 'C:\\src\\atlas\\core', rel: 'core' });
      const beside = others(this.#now).filter((r) => r.view.kind !== 'submodule');
      this.repos = on('git-nested') ? [main, ...beside] : [main];
    }
    this.elsewhere = new Map([[BILLING, [ledger(this.#now)]]]);
    if (on('git-identity-own')) main.identity = identity(SAM_REED, 'sam@laptop.example', null);
    if (on('git-identity-none')) main.identity = { ...identity('', '', null), source: 'none' };
    if (on('git-identity-drift'))
      main.identity = { ...main.identity, drift: 'changed', driftDetail: 'user.email' };
    for (const repo of this.repos) repo.view.identity = repo.identity;
    if (on('git-local')) {
      main.content.remotes = [];
      main.content.remoteBranches = [];
      main.content.locals = main.content.locals.map((b) => ({ ...b, upstream: null }));
      main.prs = NO_PRS;
    }
    if (on('git-clean')) main.content.files = [];
    if (on('git-stash-head'))
      main.content.stashes = main.content.stashes.map((s) => ({
        ...s,
        ref: { ...s.ref, base: main.content.head },
      }));
    if (on('git-head-under')) {
      const [top, below] = main.content.commits;
      if (top && below) {
        main.content.locals = [
          ...main.content.locals,
          { name: 'test-branch', oid: below.id, upstream: null, worktree: null },
        ];
        main.content.branch = 'test-branch';
        main.content.head = below.id;
        main.content.stashes = main.content.stashes.map((s) => ({ ...s, ref: { ...s.ref, base: top.id } }));
      }
    }
    if (on('git-staged')) staged(main);
    if (on('git-conflict')) conflict(main);
    if (on('git-rebase')) rebase(main);
    if (on('git-detached')) {
      main.content.branch = null;
      main.content.files = [];
    }
    if (on('git-unborn')) {
      main.content = {
        ...main.content,
        head: null,
        commits: [],
        locals: [],
        remotes: [],
        remoteBranches: [],
        tags: [],
        stashes: [],
        worktrees: [],
      };
      main.prs = NO_PRS;
    }
    if (on('git-behind')) main.content.behind = 2;
    if (on('git-history')) longHistory(main, this.#now);
    if (on('git-merge-agent')) agentMerge(main);
    if (on('git-stash-orphan')) orphanStash(main, this.#now);
    // Diffs that are not text, of each kind.
    if (on('git-diff-states'))
      main.content.files = [
        ...main.content.files,
        change('docs/logo.png', 'M', null, null, { group: 'staged', binary: true }),
        change('assets/build.bin', 'M', null, null, { binary: true }),
        change('proto', 'M', null, null, {
          submodule: { from: oid('proto old'), to: oid('proto new'), dirty: false },
        }),
      ];
    if (on('git-many'))
      main.content.files = Array.from({ length: 3000 }, (_, i) =>
        change(
          `crates/generated/src/part_${String(i).padStart(4, '0')}.rs`,
          i % 11 === 0 ? 'A' : 'M',
          i % 40,
          i % 7,
          {
            untracked: i % 11 === 0,
          },
        ),
      );
    if (on('git-split')) main.content.files = splitFiles();
    if (on('git-lanes')) {
      main.content.commits = octopus(this.#now, 14);
      main.content.head = main.content.commits[0]?.id ?? null;
      main.content.locals = [
        { name: 'main', oid: main.content.head ?? '', upstream: 'origin/main', worktree: null },
        ...Array.from({ length: 14 }, (_, b) => ({
          name: `task/branch-${b + 1}`,
          oid: main.content.commits[b + 2]?.id ?? '',
          upstream: null,
          worktree: null,
        })),
      ];
      main.content.remoteBranches = [{ remote: 'origin', name: 'main', oid: main.content.head ?? '' }];
      main.content.tags = [];
      main.content.worktrees = [];
      // A stash on a commit whose lanes beside it are all taken, as in a busy history.
      const base = main.content.commits.find((c) => c.subject === 'Main step 2');
      main.content.stashes = base
        ? [
            {
              ref: {
                index: 0,
                oid: oid('lanes stash'),
                message: 'WIP on main: Main step 2',
                branch: 'main',
                at: base.at + MINUTE,
                base: base.id,
              },
              files: [change('src/lib.rs', 'M', 2, 1, { group: 'staged' })],
            },
          ]
        : [];
    }
    if (on('git-big') || on('git-graph-cut')) {
      main.content.commits = big(this.#now, on('git-graph-cut') ? 23_000 : 20_000);
      main.content.head = main.content.commits[0]?.id ?? null;
      main.content.locals = [
        { name: 'main', oid: main.content.head ?? '', upstream: 'origin/main', worktree: null },
      ];
      main.content.remoteBranches = [
        { remote: 'origin', name: 'main', oid: main.content.commits[40]?.id ?? '' },
      ];
      main.content.tags = [];
      main.content.worktrees = [];
    }
    if (on('git-refs-many')) manyRefs(main);
    // The reference draws Undo and Redo as ready; before the first commit there is nothing to undo.
    if ((on('git-undo') || on('ref')) && !on('git-unborn')) {
      main.undo.push({ kind: 'commit', label: 'Add a resize test', before: structuredClone(main.content) });
      main.redo.push({ kind: 'stash', label: 'stash@{0}', before: structuredClone(main.content) });
    }
    if (on('git-worktree')) this.#worktree(main);
    // The folder of the worktree that has task/portability was deleted: git still counts it.
    if (on('git-worktree-gone'))
      main.content.worktrees = main.content.worktrees.map((w) =>
        w.branch === 'task/portability' ? { ...w, missing: true, repo: null } : w,
      );
    if (on('git-worktree') && on('git-worktree-crowd')) {
      const oid = main.content.locals.find((b) => b.name === GIT_HUNKS.branch)?.oid;
      if (oid) main.content.tags.push({ name: 'hunks-review', oid, annotated: false, at: null });
    }
    if (on('git-none') || on('git-load') || this.#nested) this.#folder = { state: 'none' };
    if (on('git-foreign')) this.#folder = { state: 'notTrusted', path: 'C:\\src\\atlas' };
    if (on('git-trusted-folder')) this.#trusted = ['C:\\src\\atlas\\vendor\\billing-sdk'];
    if (on('git-bare')) this.#folder = { state: 'bare' };
    if (on('git-damaged'))
      this.#folder = {
        state: 'broken',
        code: 'damaged',
        detail: 'fatal: loose object 9f31c0a (stored in .git/objects/9f/31c0a) is corrupt',
      };
    if (on('git-nogit')) this.#folder = { state: 'gitMissing' };
    if (on('git-oldgit')) this.#folder = { state: 'gitTooOld', found: '2.30.1' };
    if (on('git-gone')) this.#folder = { state: 'missing' };
    if (on('git-refused')) this.#folder = { state: 'refused', reason: 'denied' };
    if (this.#folder.state !== 'ok' && !this.#nested) this.repos.length = 0;
  }

  /** The chat "Clamp terminal resize" runs in a worktree. */
  #worktree(main: Repo): void {
    const tree = plain(this.#now, {
      id: 'wt-git-hunks',
      name: 'git-hunks',
      path: GIT_HUNKS.path,
      rel: GIT_HUNKS.path,
      kind: 'worktree',
      parent: 'atlas',
      worktree: { origin: 'monolith', worktreeId: GIT_HUNKS.id, chats: [], locked: false },
    });
    tree.content.branch = GIT_HUNKS.branch;
    tree.content.head = main.content.commits[2]?.id ?? null;
    tree.content.files = [change('crates/git/src/hunks.rs', 'M', 18, 2)];
    this.repos.push(tree);
    // The repository's own list names it as Monolith's.
    main.content.worktrees = main.content.worktrees.map((w) =>
      w.name === 'git-hunks' ? { ...w, origin: 'monolith', worktreeId: GIT_HUNKS.id } : w,
    );
  }

  // ---- Reads ----

  /** What is reachable from `from`. */
  #reach(c: Content, from: readonly (string | null)[]): Set<string> {
    const byId = new Map(c.commits.map((x) => [x.id, x]));
    const seen = new Set<string>();
    const next = from.filter((id): id is string => id !== null);
    for (let id = next.pop(); id !== undefined; id = next.pop()) {
      if (seen.has(id)) continue;
      seen.add(id);
      next.push(...(byId.get(id)?.parents ?? []));
    }
    return seen;
  }

  #count(c: Content, of: string | null, without: string | null): number {
    const there = this.#reach(c, [without]);
    return [...this.#reach(c, [of])].filter((id) => !there.has(id)).length;
  }

  #local(c: Content): Content['locals'][number] | undefined {
    return c.locals.find((b) => b.name === c.branch);
  }

  #upstream(c: Content, name: string | null | undefined): Content['remoteBranches'][number] | undefined {
    return c.remoteBranches.find((b) => `${b.remote}/${b.name}` === name);
  }

  detail(repo: Repo): RepoDetail {
    const c = repo.content;
    const local = this.#local(c);
    const up = this.#upstream(c, local?.upstream);
    const ahead = up ? this.#count(c, c.head, up.oid) : 0;
    const head = c.commits.find((x) => x.id === c.head);
    const tag = c.tags.find((t) => t.oid === c.head)?.name;
    const label = c.branch ?? tag ?? c.head?.slice(0, 7) ?? '';
    const [origin] = c.remotes;
    const inOrder = (g: ChangeEntry['group']) => c.files.filter((f) => f.group === g);
    const unfinished = c.op ? ('unfinished' as const) : null;
    // What the core holds against the last step: it was pushed, or its files changed since.
    const held = this.#world.flags.has('git-undo-pushed')
      ? ('pushed' as const)
      : this.#world.flags.has('git-undo-changed')
        ? ('changed' as const)
        : null;
    return {
      brief: {
        head: {
          kind: c.head === null ? 'unborn' : c.branch === null ? 'detached' : 'branch',
          branch: c.branch,
          oid: c.head,
          label,
        },
        ahead,
        behind: c.behind,
        changed: c.files.length > 0,
        conflicts: c.files.some((f) => f.group === 'conflict'),
        upstream: up !== undefined,
        remotes: c.remotes.length > 0,
      },
      upstream: up
        ? { name: `${up.remote}/${up.name}`, remote: up.remote, branch: up.name, gone: false }
        : null,
      push:
        origin && c.branch !== null && c.head !== null
          ? {
              remote: origin.name,
              branch: up?.name ?? c.branch,
              name: `${origin.name}/${up?.name ?? c.branch}`,
              ahead,
              rewritten: this.#world.flags.has('git-rewritten'),
              new: up === undefined,
            }
          : null,
      remotes: c.remotes,
      files: [...inOrder('conflict'), ...inOrder('staged'), ...inOrder('unstaged')],
      total: c.files.length,
      truncated: false,
      keptOut: [],
      op: c.op,
      stashes: c.stashes.length,
      identity: repo.identity,
      undo: repo.undo.at(-1)
        ? { kind: repo.undo.at(-1)?.kind ?? '', label: repo.undo.at(-1)?.label ?? '' }
        : null,
      undoOff: repo.undo.length > 0 ? (unfinished ?? held) : 'nothing',
      redo: repo.redo.at(-1)
        ? { kind: repo.redo.at(-1)?.kind ?? '', label: repo.redo.at(-1)?.label ?? '' }
        : null,
      redoOff: repo.redo.length > 0 ? (unfinished ?? (held === 'changed' ? held : null)) : 'nothing',
      pushedHead: up ? ahead === 0 : false,
      headMessage: head ? [head.subject, head.body].filter(Boolean).join('\n\n') : null,
      pendingMessage: c.pending,
      submodulesBehind: this.#world.flags.has('git-submodules') ? ['proto'] : [],
      fetchedAt: repo.fetchedAt,
      marked: inOrder('conflict')
        .map((f) => f.path)
        .filter((p) => this.files.marked(p)),
      sides: c.op || inOrder('conflict').length > 0 ? this.#names(c) : null,
    };
  }

  /** A project's repositories: none while its folder holds none. */
  of(project: string): Repo[] {
    if (project === ATLAS) return this.#folder.state === 'ok' || this.#nested ? this.repos : [];
    return this.elsewhere.get(project) ?? [];
  }

  /** The repositories `git_project_identities` lists for a project. */
  projectRepos(project: string): ProjectRepo[] {
    return this.of(project).map((r) => ({
      id: r.view.id,
      name: r.view.name,
      rel: r.view.rel,
      kind: r.view.kind,
      identity: r.identity,
      error: null,
    }));
  }

  setIdentity(repoId: string, next: RepoIdentity): boolean {
    const repo = this.find(repoId);
    if (!repo) return false;
    repo.identity = next;
    repo.view.identity = next;
    for (const send of this.#channels.values()) send({ kind: 'changed', repo: repoId, what: ['config'] });
    return true;
  }

  /**
   * The branches checked out in another worktree of the repository, at its path: as with git, the
   * main checkout's for a linked worktree, and those of the linked ones. Git switches to none of them
   * here.
   */
  #elsewhere(repo: Repo): Map<string, string> {
    const c = repo.content;
    const parent = repo.view.parent ? this.find(repo.view.parent) : undefined;
    const trees = [
      ...(parent?.content.branch ? [{ branch: parent.content.branch, path: parent.view.path }] : []),
      ...c.worktrees,
    ];
    const out = new Map<string, string>();
    for (const w of trees)
      if (w.branch && w.branch !== c.branch && w.path.toLowerCase() !== repo.view.path.toLowerCase())
        out.set(w.branch, out.get(w.branch) ?? w.path);
    return out;
  }

  refs(repo: Repo): RefsView {
    const c = repo.content;
    const elsewhere = this.#elsewhere(repo);
    const locals: LocalRef[] = c.locals.map((b) => {
      const up = this.#upstream(c, b.upstream);
      return {
        name: b.name,
        oid: b.oid,
        current: b.name === c.branch,
        upstream: b.upstream,
        ahead: up ? this.#count(c, b.oid, up.oid) : null,
        // HEAD's as its flag says; another's as git counts it.
        behind: up ? (b.name === c.branch ? c.behind : this.#count(c, up.oid, b.oid)) : null,
        gone: b.upstream !== null && up === undefined,
        worktree: b.worktree ?? elsewhere.get(b.name) ?? null,
      };
    });
    const tips: Tip[] = [];
    if (c.head !== null)
      tips.push({
        oid: c.head,
        kind: 'head',
        name: c.branch ?? 'HEAD',
        full: c.branch === null ? 'HEAD' : `refs/heads/${c.branch}`,
      });
    for (const b of c.locals)
      if (b.name !== c.branch)
        tips.push({
          oid: b.oid,
          kind: elsewhere.has(b.name) ? 'worktree' : 'local',
          name: b.name,
          full: `refs/heads/${b.name}`,
        });
    for (const b of c.remoteBranches)
      tips.push({
        oid: b.oid,
        kind: 'remote',
        name: `${b.remote}/${b.name}`,
        full: `refs/remotes/${b.remote}/${b.name}`,
      });
    for (const t of c.tags) tips.push({ oid: t.oid, kind: 'tag', name: t.name, full: `refs/tags/${t.name}` });
    return {
      locals,
      remotes: c.remotes.map((r) => ({
        name: r.name,
        head: 'main',
        branches: c.remoteBranches
          .filter((b) => b.remote === r.name)
          .map((b) => ({ name: b.name, full: `refs/remotes/${r.name}/${b.name}`, oid: b.oid })),
      })),
      tags: c.tags,
      // The core lists so many tags at most.
      tagsMore: this.#world.flags.has('git-refs-many'),
      worktrees: [
        {
          ...worktreeRef(repo.view.name, c.branch ?? '', c.head ?? ''),
          path: repo.view.path,
          main: repo.view.kind !== 'worktree',
          shown: true,
          repo: repo.view.id,
        },
        ...c.worktrees,
      ],
      stashes: c.stashes.map((s) => s.ref),
      defaultBranch: 'main',
      recent: (c.checkouts ?? []).filter((name) => c.locals.some((b) => b.name === name)).slice(0, 8),
      tips,
    };
  }

  /** A project's repositories as `git_repos` lists them; the flags' states are the first project's. */
  list(project: string = ATLAS): RepoList {
    const first = project === ATLAS;
    return {
      folder: first ? this.#folder : { state: 'ok' },
      repos: this.of(project).map((r) => ({
        ...r.view,
        brief: this.detail(r).brief,
        // As the core reads the HEAD file: the branch, the tag a detached HEAD is at, its digits.
        head:
          r.content.branch ??
          r.content.tags.find((t) => t.oid === r.content.head)?.name ??
          r.content.head?.slice(0, 7) ??
          null,
      })),
      scanning: first && this.#world.flags.has('git-load'),
      partial: first && this.#world.flags.has('git-partial'),
    };
  }

  /** A repository of any project, by its id. */
  find(id: string): Repo | undefined {
    return [...this.repos, ...[...this.elsewhere.values()].flat()].find((r) => r.view.id === id);
  }

  // ---- Diffs ----

  #diff(repo: Repo, source: DiffSource, context: number | null): FileDiff {
    const entry = repo.content.files.find((f) => f.path === source.path);
    if (entry?.submodule)
      return {
        path: source.path,
        from: null,
        what: 'submodule',
        rev: 'sub',
        hunks: [],
        truncated: false,
        oldMode: null,
        newMode: null,
        oldSize: null,
        newSize: null,
        submodule: entry.submodule,
        image: false,
      };
    // A file git lists no change of has none.
    const local = source.kind !== 'commit' && source.kind !== 'range' && source.kind !== 'stash';
    if (local && !entry)
      return {
        path: source.path,
        from: null,
        what: 'empty',
        rev: '',
        hunks: [],
        truncated: false,
        oldMode: null,
        newMode: null,
        oldSize: null,
        newSize: null,
        submodule: null,
        image: false,
      };
    return this.files.diff(repo.view.id, source, context, IMAGE.test(source.path));
  }

  /** The sides' names of a conflict: as the operation in progress names them. */
  #sides(c: Content): [string, string] {
    const op = c.op;
    const commit = (id: string | null, subject: string | null) =>
      id ? id.slice(0, 7) : `“${subject ?? ''}”`;
    if (op?.kind === 'rebase') return [op.onto, commit(op.id, op.subject)];
    if (op?.kind === 'merge') return [c.branch ?? 'HEAD', op.from];
    if (op?.kind === 'cherryPick' || op?.kind === 'revert')
      return [c.branch ?? 'HEAD', commit(op.id, op.subject)];
    return ['Your branch', c.stashes[0]?.ref.message ?? 'stash'];
  }

  #names(c: Content): { current: string; incoming: string } {
    const [current, incoming] = this.#sides(c);
    return { current, incoming };
  }

  /** A file's entries after lines of it moved, in the order git lists them. */
  #relist(repo: Repo, path: string): void {
    const c = repo.content;
    const like = c.files.find((f) => f.path === path);
    if (!like) return;
    const next = this.files.entries(repo.view.id, path, like);
    if (next === null) return;
    const rest = c.files.filter((f) => f.path !== path);
    c.files = [...rest, ...next].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  }

  // ---- Operations ----

  #need(kind: string, repo: Repo): OpNeed | null {
    const c = repo.content;
    const needs: Record<string, OpNeed> = {
      programs: {
        kind: 'programs',
        items: [
          {
            kind: 'hook',
            name: 'pre-commit',
            detail: '.githooks\\pre-commit',
            sha: 'a'.repeat(64),
            changed: false,
          },
          {
            kind: 'config',
            name: 'core.sshCommand',
            detail: 'C:\\tools\\ssh-wrapper.exe --fast',
            sha: 'b'.repeat(64),
            changed: true,
          },
        ],
      },
      // A switch that 40 files are in the way of; a pull that one new file is.
      overwritten: {
        kind: 'overwritten',
        files: [
          'crates/runtime/src/session.rs',
          'crates/runtime/src/lifecycle.rs',
          'Cargo.toml',
          ...Array.from({ length: 36 }, (_, i) => `apps/desktop/src/lib/usage/ring${i + 1}.ts`),
        ],
        untracked: ['crates/runtime/tests/resize.rs'],
      },
      overwrittenOne: { kind: 'overwritten', files: [], untracked: ['crates/runtime/tests/resize.rs'] },
      forcePush: {
        kind: 'forcePush',
        upstream: 'origin/main',
        expected: oid('upstream'),
        theirs: ['Merge task/portability', 'Renumber the viewer ADR'],
        more: true,
        isDefault: true,
      },
      pushTarget: { kind: 'pushTarget', options: ['origin/fix/rounding', 'origin/rounding'] },
      pushHost: {
        kind: 'pushHost',
        host: 'git.example.org',
        fetchHost: 'github.com',
        address: 'https://git.example.org/mirror/atlas.git',
        rewritten: false,
      },
      chooseRemote: { kind: 'chooseRemote', remotes: ['origin', 'upstream'] },
      unmerged: {
        kind: 'unmerged',
        branch: 'task/git-hunks',
        subjects: ['Stage by hunk in the Git panel', 'Commit box keeps the draft'],
        more: false,
      },
      discard: {
        kind: 'discard',
        files: c.files.filter((f) => !f.untracked).map((f) => f.path),
        untracked: c.files.filter((f) => f.untracked).map((f) => f.path),
        snapshotMissing: [],
      },
      remoteDelete: { kind: 'remoteDelete', remote: 'origin', name: 'task/usage-ring' },
      mergeParent: {
        kind: 'mergeParent',
        parents: [
          { id: oid('p1'), subject: 'Renumber the viewer ADR' },
          { id: oid('p2'), subject: 'Portability audit and plan' },
        ],
      },
      markers: { kind: 'markers', files: ['crates/runtime/src/session.rs'] },
      resetHard: { kind: 'resetHard', files: ['crates/runtime/src/session.rs'] },
    };
    return needs[kind] ?? null;
  }

  async run(
    repo: Repo,
    op: GitOp,
    answer: OpAnswer | null,
    send: (event: OpEvent) => void,
  ): Promise<OpResult> {
    const id = ++this.#op;
    send({ kind: 'started', id, cancellable: true });
    const { need, error, prompt } = gitMockValues;
    // The core asks resetHard only before a hard reset, whose commit the question names.
    const asks = need === 'resetHard' ? op.op === 'reset' && op.mode === 'hard' : op.op !== 'stage';
    if (need && answer === null && asks) {
      const asked = this.#need(need, repo);
      if (asked) return { kind: 'need', need: asked };
    }
    if (prompt && NETWORK.includes(op.op)) {
      const asked = ++this.#prompt;
      const kind =
        prompt === 'host'
          ? {
              kind: 'hostKey' as const,
              host: 'github.com',
              key: 'ED25519 SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU',
            }
          : { kind: prompt === 'pin' ? ('pin' as const) : ('passphrase' as const), key: 'id_ed25519' };
      send({ kind: 'prompt', id: asked, prompt: kind });
      const given = await new Promise<string | null>((resolve) => this.#asking.set(asked, resolve));
      this.#asking.delete(asked);
      send({ kind: 'promptEnded', id: asked });
      if (given === null) {
        this.#outputs.set(id, 'git@github.com: Permission denied (publickey).\n');
        return {
          kind: 'failed',
          failure: {
            code: prompt === 'host' ? 'hostKeyUnknown' : 'sshDenied',
            subject: 'github.com',
            files: [],
            line: 'git@github.com: Permission denied (publickey).',
            output: true,
            op: id,
          },
          detail: this.detail(repo),
        };
      }
    }
    // What a host refuses of a new repository is said of Create and add only.
    const ofHost = error === 'repoExists' || error === 'cannotCreate';
    if (error && (!ofHost || op.op === 'remoteCreate')) {
      this.#outputs.set(id, `error: ${error}\nThe mocks print a second line.\n`);
      await wait(60);
      return {
        kind: 'failed',
        failure: {
          code: error,
          subject:
            error === 'hookFailed' ? 'pre-commit' : error === 'refusedByRemote' ? 'protected branch' : null,
          files: error === 'protected' || error === 'readOnly' || error === 'badPath' ? ['src/aux.rs'] : [],
          line: 'fatal: the mocks say so',
          output: true,
          op: id,
        },
        detail: this.detail(repo),
      };
    }
    if (this.#world.flags.has('git-running')) {
      // As the core reports it: at most ten times a second.
      for (const event of progressOf(op)) {
        send(event);
        await wait(100);
      }
      const ended = await new Promise<'cancelled'>((resolve) => this.#running.set(id, resolve));
      if (ended) return { kind: 'cancelled', detail: this.detail(repo) };
    }
    if (this.#world.flags.has('git-slow') && !STAGING.includes(op.op)) {
      for (const event of progressOf(op)) {
        send(event);
        await wait(100);
      }
      await wait(1400);
    }
    await wait(op.op === 'stage' || op.op === 'unstage' ? 40 : 90);
    // A branch checked out in another worktree: git refuses to switch to it here.
    const wanted =
      op.op === 'switch' && (op.to.kind === 'local' || op.to.kind === 'remote') ? op.to.name : null;
    const taken = wanted === null ? undefined : this.#elsewhere(repo).get(wanted);
    if (wanted !== null && taken !== undefined) {
      const line = `fatal: '${wanted}' is already used by worktree at '${taken}'`;
      this.#outputs.set(id, `${line}\n`);
      return {
        kind: 'failed',
        failure: { code: 'checkedOutElsewhere', subject: taken, files: [], line, output: true, op: id },
        detail: this.detail(repo),
      };
    }
    // A branch that is not checked out goes only forward, and never under another worktree.
    if (op.op === 'branchPull') {
      const c = repo.content;
      const local = c.locals.find((b) => b.name === op.name);
      const up = this.#upstream(c, local?.upstream);
      const there = this.#elsewhere(repo).get(op.name);
      if (local && there !== undefined) {
        const line = `fatal: refusing to fetch into branch 'refs/heads/${op.name}' checked out at '${there}'`;
        this.#outputs.set(id, `${line}\n`);
        return {
          kind: 'failed',
          failure: { code: 'checkedOutElsewhere', subject: there, files: [], line, output: true, op: id },
          detail: this.detail(repo),
        };
      }
      if (local && up && !this.#reach(c, [up.oid]).has(local.oid)) {
        const upstream = `${up.remote}/${up.name}`;
        const line = `${op.name} has commits ${upstream} does not have`;
        return {
          kind: 'failed',
          failure: { code: 'diverged', subject: upstream, files: [upstream], line, output: false, op: id },
          detail: this.detail(repo),
        };
      }
    }
    const before = structuredClone(repo.content);
    const asked = this.#ask(repo, op, answer);
    if (asked) return { kind: 'need', need: asked };
    this.#said = null;
    const step = this.#apply(repo, op);
    // As the core does, an undone commit's message comes back for the draft.
    const undone = step === 'undo' && repo.undo.at(-1)?.kind === 'commit' ? this.#message(repo) : null;
    if (step === 'undo' || step === 'redo') this.#back(repo, step);
    else if (step) {
      repo.undo.push({ ...step, before });
      repo.redo = [];
    }
    const note: OpNote | null = undone === null ? this.#said : { kind: 'draft', message: undone };
    return { kind: 'done', detail: this.detail(repo), refsMoved: true, note };
  }

  /**
   * A remote branch checked out, as the core does it: as the local branch of its name, made where
   * there is none, and brought up to the remote one where it has nothing of its own and tracks that
   * one or none. What became of it is the operation's note.
   */
  #tracking(c: Content, remote: string, name: string): Omit<Step, 'before'> | null {
    const there = c.remoteBranches.find((b) => b.remote === remote && b.name === name);
    if (!there) return null;
    const full = `${remote}/${name}`;
    const switched = c.branch !== name;
    const said = (
      made: boolean,
      forwarded: boolean,
      ahead = 0,
      behind = 0,
      follows: string | null = null,
    ) => {
      this.#said = { kind: 'tracking', branch: name, switched, made, forwarded, ahead, behind, follows };
    };
    let local = c.locals.find((b) => b.name === name);
    let forwarded = false;
    if (!local) {
      local = { name, oid: there.oid, upstream: full, worktree: null };
      c.locals.push(local);
      said(true, false);
    } else {
      const ahead = this.#count(c, local.oid, there.oid);
      const behind = this.#count(c, there.oid, local.oid);
      const follows = local.upstream !== null && local.upstream !== full ? local.upstream : null;
      forwarded = ahead === 0 && behind > 0 && follows === null;
      if (forwarded) {
        local.oid = there.oid;
        said(false, true);
      } else said(false, false, ahead, behind, follows);
    }
    checkedOut(c, name);
    c.branch = name;
    c.head = local.oid;
    if (switched) return { kind: 'switch', label: name };
    return forwarded ? { kind: 'merge', label: full } : null;
  }

  /** The message of the commit HEAD is at. */
  #message(repo: Repo): string | null {
    const c = repo.content;
    const head = c.commits.find((x) => x.id === c.head);
    return head ? [head.subject, head.body].filter(Boolean).join('\n\n') : null;
  }

  /** The checks before a worktree Monolith did not make goes: what it holds that nothing else has. */
  #removal(repo: Repo, path: string): RemovalCheck {
    const tree = repo.content.worktrees.find((w) => w.path === path);
    const dirty = tree?.branch === 'task/portability';
    return {
      path,
      branch: tree?.branch ?? null,
      worktree: null,
      checks: [
        { id: 'changes', state: 'ok', count: 0, items: [], detail: null },
        dirty
          ? { id: 'untracked', state: 'blocks', count: 1, items: ['notes/plan.md'], detail: null }
          : { id: 'untracked', state: 'ok', count: 0, items: [], detail: null },
        { id: 'unpushed', state: dirty ? 'warns' : 'ok', count: dirty ? 2 : 0, items: [], detail: null },
        { id: 'outsideSessions', state: 'unknown', count: 0, items: [], detail: null },
      ],
      canRemove: !dirty,
      needsConfirm: ['outsideSessions'],
      cliWorktrees: [],
    };
  }

  /** What the core asks before it loses something. */
  #ask(repo: Repo, op: GitOp, answer: OpAnswer | null): OpNeed | null {
    if (answer !== null) return null;
    // As the core does, every time: the checks, which the click of Remove answers.
    if (op.op === 'worktreeRemove') return { kind: 'worktreeChecks', ...this.#removal(repo, op.path) };
    if (op.op === 'discard' || op.op === 'discardAll') {
      const files = op.op === 'discard' ? op.files : repo.content.files;
      return {
        kind: 'discard',
        files: files.filter((f) => !f.untracked).map((f) => f.path),
        untracked: files.filter((f) => f.untracked).map((f) => f.path),
        snapshotMissing: [],
      };
    }
    // As the core does before every hard reset: what it writes over, maybe nothing.
    if (op.op === 'reset' && op.mode === 'hard') {
      const files = [...new Set(repo.content.files.filter((f) => !f.untracked).map((f) => f.path))];
      return { kind: 'resetHard', files };
    }
    if (op.op === 'forcePush') return this.#need('forcePush', repo);
    if (op.op === 'remoteBranchDelete') return { kind: 'remoteDelete', remote: op.remote, name: op.name };
    if (op.op === 'branchDelete') {
      // As the core does, every time: the commits only this branch has, maybe none.
      const c = repo.content;
      const b = c.locals.find((x) => x.name === op.name);
      return {
        kind: 'unmerged',
        branch: op.name,
        subjects: b
          ? c.commits
              .filter((x) => this.#reach(c, [b.oid]).has(x.id) && !this.#reach(c, [c.head]).has(x.id))
              .map((x) => x.subject)
          : [],
        more: false,
      };
    }
    return null;
  }

  #back(repo: Repo, way: 'undo' | 'redo'): void {
    const [from, to] = way === 'undo' ? [repo.undo, repo.redo] : [repo.redo, repo.undo];
    const step = from.pop();
    if (!step) return;
    to.push({ ...step, before: structuredClone(repo.content) });
    repo.content = step.before;
  }

  #commit(c: Content, subject: string, body: string, parents: string[], files: ChangeEntry[]): string {
    const id = oid(`${subject} ${c.commits.length} ${parents.join()}`);
    c.commits.unshift({ id, parents, author: SAM, at: Date.now(), subject, body, files });
    c.head = id;
    const local = this.#local(c);
    if (local) local.oid = id;
    else if (c.branch !== null) c.locals.push({ name: c.branch, oid: id, upstream: null, worktree: null });
    return id;
  }

  /**
   * As the core squashes: commits next to each other on HEAD's first-parent line, no merge among
   * them, become one on the parent of the oldest, a new commit of whoever squashes, now; every
   * commit above them is made again on it. The work stays. The subject of what it made, or null
   * when it is no such run.
   */
  #squash(c: Content, ids: readonly string[], message: string): string | null {
    const byId = new Map(c.commits.map((x) => [x.id, x]));
    const line: Commit[] = [];
    for (let at = byId.get(c.head ?? ''); at; at = byId.get(at.parents[0] ?? '')) line.push(at);
    const places = ids.map((id) => line.findIndex((x) => x.id === id)).sort((a, b) => a - b);
    const [top, bottom] = [places[0] ?? -1, places.at(-1) ?? -1];
    if (c.branch === null || ids.length < 2 || top < 0 || bottom - top + 1 !== ids.length) return null;
    const run = line.slice(top, bottom + 1);
    const oldest = run.at(-1);
    if (!oldest || run.some((x) => x.parents.length > 1)) return null;
    const [subject = '', ...rest] = message.trim().split('\n');
    const files = [...new Map(run.flatMap((x) => x.files).map((f) => [f.path, f])).values()];
    const made: Commit = {
      ...oldest,
      id: oid(`squash ${ids.join()} ${message}`),
      author: SAM,
      at: Date.now(),
      parents: oldest.parents.slice(0, 1),
      subject: subject.trim(),
      body: rest.join('\n').trim(),
      files,
    };
    const again: Commit[] = [made];
    for (const x of line.slice(0, top).reverse()) {
      const below = again[0]?.id ?? '';
      again.unshift({ ...x, id: oid(`again ${x.id} ${below}`), parents: [below, ...x.parents.slice(1)] });
    }
    c.commits = [...again, ...c.commits];
    c.head = again[0]?.id ?? c.head;
    const local = this.#local(c);
    if (local && c.head) local.oid = c.head;
    return made.subject;
  }

  /** Changes the repository; returns what Undo would take back. */
  #apply(repo: Repo, op: GitOp): Omit<Step, 'before'> | 'undo' | 'redo' | null {
    const c = repo.content;
    // A group keeps git's order, by path byte by byte, as the lists show what is on its way already.
    const move = (paths: readonly string[] | null, from: ChangeEntry['group'], to: ChangeEntry['group']) => {
      c.files = c.files
        .map((f) =>
          f.group === from && (paths === null || paths.includes(f.path))
            ? {
                ...f,
                group: to,
                untracked: to === 'unstaged' && f.letter === 'A',
                conflict: null,
                letter: f.letter === '!' ? 'M' : f.letter,
              }
            : f,
        )
        .sort((a, b) => {
          const [x, y] = [`${a.group}\0${a.path}`, `${b.group}\0${b.path}`];
          return x < y ? -1 : x > y ? 1 : 0;
        });
    };
    // The lines of files with a model of their own go along.
    const whole = (paths: readonly string[] | null, to: 'staged' | 'unstaged') => {
      for (const f of c.files)
        if (paths === null || paths.includes(f.path)) this.files.move(repo.view.id, f.path, to);
    };
    const step = (kind: string, label: string) => ({ kind, label });
    const here = () => c.branch ?? c.head?.slice(0, 7) ?? '';
    switch (op.op) {
      case 'stage':
        whole(op.paths, 'staged');
        move(op.paths, 'unstaged', 'staged');
        return null;
      case 'stageAll':
        whole(null, 'staged');
        move(null, 'unstaged', 'staged');
        return null;
      case 'unstage':
        whole(op.paths, 'unstaged');
        move(op.paths, 'staged', 'unstaged');
        return null;
      case 'unstageAll':
        whole(null, 'unstaged');
        move(null, 'staged', 'unstaged');
        return null;
      case 'markResolved':
        move(op.paths, 'conflict', 'staged');
        return null;
      case 'stageLines':
      case 'unstageLines':
      case 'discardLines': {
        const { path } = op.source;
        if (this.files.lines(repo.view.id, op.op, op.source, op.rev, op.picks) === null) {
          // A file without lines of its own moves as a whole.
          if (op.op === 'stageLines') move([path], 'unstaged', 'staged');
          else if (op.op === 'unstageLines') move([path], 'staged', 'unstaged');
          else c.files = c.files.filter((f) => f.path !== path || f.group !== 'unstaged');
        } else this.#relist(repo, path);
        return op.op === 'discardLines' ? step('discardLines', path) : null;
      }
      case 'resolve':
        if (op.how.kind === 'text') this.files.resolved(op.path, op.how.text);
        move([op.path], 'conflict', 'staged');
        return null;
      case 'resolveReset':
        this.files.restart(op.path);
        c.files = c.files.map((f) =>
          f.path === op.path
            ? { ...f, group: 'conflict', letter: '!', conflict: f.conflict ?? 'bothChanged' }
            : f,
        );
        return null;
      case 'resolveAll':
        move(op.paths, 'conflict', 'staged');
        return null;
      case 'discard': {
        const gone = op.files.map((f) => `${f.group} ${f.path}`);
        c.files = c.files.filter((f) => !gone.includes(`${f.group} ${f.path}`));
        return step('discard', op.files[0]?.path ?? '');
      }
      case 'discardAll':
        c.files = c.files.filter((f) => f.group === 'conflict');
        return step('discard', here());
      case 'ignore': {
        const { path } = op.what;
        c.files = c.files.filter((f) => f.path !== path);
        return step('ignore', path);
      }
      case 'commit': {
        const [subject = '', ...rest] = op.message.split('\n');
        const files = c.files.filter((f) => f.group === 'staged');
        const head = c.commits.find((x) => x.id === c.head);
        if (op.amend && head) {
          c.commits = c.commits.filter((x) => x !== head);
          this.#commit(c, subject, rest.join('\n').trim(), head.parents, [...head.files, ...files]);
        } else this.#commit(c, subject, rest.join('\n').trim(), c.head === null ? [] : [c.head], files);
        c.files = c.files.filter((f) => f.group !== 'staged');
        c.op = null;
        c.pending = null;
        return step(op.amend ? 'amend' : 'commit', subject);
      }
      case 'fetch':
        repo.fetchedAt = Date.now();
        // Two commits came for HEAD's branch, once.
        if (this.#world.flags.has('git-fetch-brings') && c.behind === 0) c.behind = 2;
        return null;
      case 'pull':
        c.behind = 0;
        return step('pull', this.#local(c)?.upstream ?? '');
      case 'push':
      case 'forcePush': {
        const local = this.#local(c);
        const [origin] = c.remotes;
        if (!local || !origin) return null;
        const name = local.upstream?.slice(origin.name.length + 1) ?? local.name;
        local.upstream = `${origin.name}/${name}`;
        c.remoteBranches = [
          ...c.remoteBranches.filter((b) => b.name !== name || b.remote !== origin.name),
          { remote: origin.name, name, oid: local.oid },
        ];
        return null;
      }
      case 'switch': {
        const { to } = op;
        if (to.kind === 'remote') return this.#tracking(c, to.remote, to.name);
        if (to.kind === 'local') {
          checkedOut(c, to.name);
          c.branch = to.name;
          c.head = c.locals.find((b) => b.name === to.name)?.oid ?? c.head;
        } else {
          c.branch = null;
          if (to.kind === 'commit') c.head = to.id;
          else if (to.kind === 'tag') c.head = c.tags.find((x) => x.name === to.name)?.oid ?? c.head;
        }
        return step('switch', here());
      }
      case 'branchCreate':
        c.locals.push({ name: op.name, oid: op.start ?? c.head ?? '', upstream: null, worktree: null });
        if (op.switch) {
          checkedOut(c, op.name);
          c.branch = op.name;
          c.head = op.start ?? c.head;
        }
        return step('branchCreate', op.name);
      case 'branchRename':
        c.locals = c.locals.map((b) => (b.name === op.from ? { ...b, name: op.to } : b));
        if (c.branch === op.from) c.branch = op.to;
        return step('branchRename', op.to);
      case 'branchDelete':
        c.locals = c.locals.filter((b) => b.name !== op.name);
        return step('branchDelete', op.name);
      case 'branchUpstream':
        c.locals = c.locals.map((b) =>
          b.name === op.name
            ? { ...b, upstream: op.upstream ? `${op.upstream.remote}/${op.upstream.branch}` : null }
            : b,
        );
        return null;
      case 'branchPush': {
        // To what it follows, else published to the first remote and followed from then on.
        const local = c.locals.find((b) => b.name === op.name);
        const up = this.#upstream(c, local?.upstream);
        const to = up ?? (c.remotes[0] ? { remote: c.remotes[0].name, name: op.name } : null);
        if (!local || !to) return null;
        local.upstream = `${to.remote}/${to.name}`;
        c.remoteBranches = [
          ...c.remoteBranches.filter((b) => b.name !== to.name || b.remote !== to.remote),
          { remote: to.remote, name: to.name, oid: local.oid },
        ];
        return null;
      }
      case 'branchForward':
      case 'branchPull': {
        // Forward to what it follows (`gitOp` refused it otherwise); Undo moves it back.
        const local = c.locals.find((b) => b.name === op.name);
        const up = this.#upstream(c, local?.upstream);
        if (!local || !up || local.oid === up.oid) return null;
        local.oid = up.oid;
        return step('forward', op.name);
      }
      case 'remoteBranchDelete':
        c.remoteBranches = c.remoteBranches.filter((b) => b.remote !== op.remote || b.name !== op.name);
        return null;
      case 'tagCreate':
        c.tags = [
          { name: op.name, oid: op.commit, annotated: op.message != null, at: Date.now() },
          ...c.tags,
        ];
        return step('tagCreate', op.name);
      case 'tagDelete':
        c.tags = c.tags.filter((x) => x.name !== op.name);
        return step('tagDelete', op.name);
      case 'remoteAdd':
        c.remotes = [...c.remotes, { ...remote(op.name, 'sreed/atlas'), address: op.address }];
        return null;
      case 'remoteCreate': {
        const { to } = op;
        const path = `${to.owner}/${to.name}`;
        c.remotes = [...c.remotes, { ...remote(to.remote, path, to.hostId) }];
        const local = this.#local(c);
        if (to.push && local) {
          local.upstream = `${to.remote}/${local.name}`;
          c.remoteBranches = [...c.remoteBranches, { remote: to.remote, name: local.name, oid: local.oid }];
        }
        return null;
      }
      case 'remoteAddress':
        c.remotes = c.remotes.map((r) => (r.name === op.name ? { ...r, address: op.address } : r));
        return null;
      case 'remoteRename':
        c.remotes = c.remotes.map((r) => (r.name === op.from ? { ...r, name: op.to } : r));
        c.remoteBranches = c.remoteBranches.map((b) => (b.remote === op.from ? { ...b, remote: op.to } : b));
        return null;
      case 'remoteRemove':
        c.remotes = c.remotes.filter((r) => r.name !== op.name);
        c.remoteBranches = c.remoteBranches.filter((b) => b.remote !== op.name);
        return null;
      case 'merge': {
        const at = [...c.locals, ...c.remoteBranches].find((b) =>
          'remote' in b ? `${b.remote}/${b.name}` === op.name : b.name === op.name,
        );
        if (at) this.#commit(c, `Merge ${op.name}`, '', [c.head ?? '', at.oid], []);
        return step('merge', op.name);
      }
      case 'cherryPick': {
        const picked = c.commits.find((x) => x.id === op.commit);
        if (op.onto) {
          c.branch = op.onto;
          c.head = this.#local(c)?.oid ?? c.head;
        }
        if (picked) this.#commit(c, picked.subject, picked.body, [c.head ?? ''], picked.files);
        return step('cherryPick', picked?.subject ?? '');
      }
      case 'revert': {
        const reverted = c.commits.find((x) => x.id === op.commit);
        this.#commit(c, `Revert "${reverted?.subject ?? ''}"`, '', [c.head ?? ''], reverted?.files ?? []);
        return step('revert', reverted?.subject ?? '');
      }
      // In the order given, as git's sequencer takes them.
      case 'cherryPickMany': {
        let last = '';
        for (const id of op.commits) {
          const picked = c.commits.find((x) => x.id === id);
          if (picked) this.#commit(c, picked.subject, picked.body, [c.head ?? ''], picked.files);
          last = picked?.subject ?? last;
        }
        return step('cherryPick', last);
      }
      case 'revertMany': {
        let last = '';
        for (const id of op.commits) {
          const reverted = c.commits.find((x) => x.id === id);
          this.#commit(c, `Revert "${reverted?.subject ?? ''}"`, '', [c.head ?? ''], reverted?.files ?? []);
          last = reverted?.subject ?? last;
        }
        return step('revert', last);
      }
      case 'squash': {
        const made = this.#squash(c, op.commits, op.message);
        return made ? step('squash', made) : null;
      }
      case 'reset': {
        c.head = op.commit;
        const local = this.#local(c);
        if (local) local.oid = op.commit;
        if (op.mode === 'hard') c.files = c.files.filter((f) => f.untracked);
        return step('reset', op.commit.slice(0, 7));
      }
      case 'proceed': {
        // The step it stopped at is committed with git's message, and what is in progress ends.
        const staged = c.files.filter((f) => f.group === 'staged');
        if (staged.length > 0 && c.pending)
          this.#commit(c, c.pending, '', c.head === null ? [] : [c.head], staged);
        c.files = c.files.filter((f) => f.group !== 'staged' && f.group !== 'conflict');
        c.op = null;
        c.pending = null;
        return null;
      }
      case 'skip':
      case 'abort':
        c.op = null;
        c.pending = null;
        c.files = c.files.filter((f) => f.group !== 'conflict');
        return null;
      case 'stashPush': {
        const taken = c.files.filter((f) => op.paths == null || op.paths.includes(f.path));
        const message = op.message ?? `WIP on ${here()}`;
        c.files = c.files.filter((f) => !taken.includes(f));
        c.stashes = [
          {
            ref: {
              index: 0,
              oid: oid(`stash ${message} ${c.stashes.length} ${taken.length}`),
              message,
              branch: c.branch,
              at: Date.now(),
              base: c.head,
            },
            files: taken,
          },
          ...c.stashes,
        ];
        return step('stashPush', message);
      }
      case 'stashPop':
      case 'stashApply': {
        const stash = c.stashes.find((s) => s.ref.oid === op.oid);
        if (!stash) return null;
        const there = new Set(c.files.map((f) => f.path));
        c.files = [...c.files, ...stash.files.filter((f) => !there.has(f.path))];
        if (op.op === 'stashPop') c.stashes = c.stashes.filter((s) => s !== stash);
        return step(op.op, stash.ref.message);
      }
      case 'stashDrop': {
        const stash = c.stashes.find((s) => s.ref.oid === op.oid);
        c.stashes = c.stashes.filter((s) => s !== stash);
        return step('stashDrop', stash?.ref.message ?? '');
      }
      case 'stashRename':
        c.stashes = c.stashes.map((s) =>
          s.ref.oid === op.oid ? { ...s, ref: { ...s.ref, message: op.message } } : s,
        );
        return step('stashRename', op.message);
      case 'stashBranch': {
        const stash = c.stashes.find((s) => s.ref.oid === op.oid);
        c.locals.push({ name: op.name, oid: c.head ?? '', upstream: null, worktree: null });
        c.branch = op.name;
        c.files = [...c.files, ...(stash?.files ?? [])];
        c.stashes = c.stashes.filter((s) => s !== stash);
        return null;
      }
      case 'worktreeLock':
      case 'worktreeUnlock':
        c.worktrees = c.worktrees.map((w) =>
          w.path === op.path ? { ...w, locked: op.op === 'worktreeLock' } : w,
        );
        return null;
      case 'worktreeRemove':
      case 'worktreeForget':
        c.worktrees = c.worktrees.filter((w) => w.path !== op.path);
        return null;
      case 'undo':
      case 'redo':
        return op.op;
      default:
        return null;
    }
  }

  // ---- The commands ----

  api(): GitApi {
    const at = <T>(id: string, read: (repo: Repo) => T | Promise<T>) => {
      const repo = this.find(id);
      return repo ? Promise.resolve(read(repo)).then((data) => ok(data)) : refused('repoUnknown');
    };
    return fakeGitApi({
      ...remoteApi(
        () => gitMockValues.remotes,
        this.#now,
        (id) => (this.find(id)?.content.remotes.length ?? 0) > 0,
      ),
      gitRepos: async (project) => {
        await wait(20);
        return ok(this.list(project));
      },
      gitRepo: async (id, level) => {
        await wait(15);
        if (this.#world.flags.has('git-unreadable')) return refused('gitFailed', 'index file corrupt');
        return at(id, (repo) =>
          level === 'brief' ? { ...this.detail(repo), files: [] } : this.detail(repo),
        );
      },
      gitRefs: async (id) => {
        await wait(15);
        return at(id, (repo) => this.refs(repo));
      },
      gitGraph: async (id, tips, skip, limit, _ordered, channel) => {
        const repo = this.find(id);
        if (!repo) return refused('repoUnknown');
        if (this.#world.flags.has('git-graph-load')) await wait(60_000);
        if (this.#world.flags.has('git-graph-failed'))
          return refused('gitFailed', 'loose object 9f31c0a is corrupt');
        await wait(10);
        const c = repo.content;
        const wanted = this.#reach(c, tips);
        const all = c.commits.filter((x) => wanted.has(x.id));
        const page = all.slice(skip, skip + limit);
        // The core cuts the first page after the top off once its first rows are sent: the
        // webview has the rest of what was sent after the answer.
        const cut = skip > 0 && this.#world.flags.has('git-graph-cut') && !this.#cut;
        if (cut) this.#cut = true;
        const authors: { name: string; email: string }[] = [];
        for (let i = 0; i < page.length;) {
          const size = i === 0 ? 300 : 2000;
          const known = authors.length;
          const rows: GraphRow[] = page.slice(i, i + size).map((x) => {
            let author = authors.findIndex((a) => a.email === x.author.email);
            if (author < 0) author = authors.push(x.author) - 1;
            return { id: x.id, parents: x.parents, author, at: x.at, subject: x.subject };
          });
          const chunk = { authors: authors.slice(known), rows, ordered: true };
          if (cut && i > 0) setTimeout(() => channel.onmessage(chunk), 300);
          else channel.onmessage(chunk);
          i += size;
          if (i < page.length) await wait(0);
        }
        if (cut) return refused('cancelled', 'the graph is not needed any more');
        return ok({ total: page.length, more: skip + limit < all.length, ordered: true });
      },
      gitFilter: async (id, tips, filter, days, channel) => {
        const repo = this.find(id);
        if (!repo) return refused('repoUnknown');
        await wait(this.#world.flags.has('git-filter-slow') ? 60_000 : 30);
        const c = repo.content;
        const wanted = this.#reach(c, tips);
        const found = filterCommits(
          c.commits.filter((x) => wanted.has(x.id)),
          filter,
          days,
        );
        if ('error' in found) return refused('invalid', found.error);
        if (found.ids.length > 0 && !keepsAll(filter)) {
          const chunk = { ids: found.ids };
          // As the webview has it: a chunk of 8 KB or more is fetched once it is told of it, after
          // the answer.
          if (JSON.stringify(chunk).length < LARGE_CHUNK) channel.onmessage(chunk);
          else setTimeout(() => channel.onmessage(chunk), 40);
        }
        return ok(found.end);
      },
      gitCommitView: async (id, commit) => {
        await wait(25);
        const repo = this.find(id);
        const c = repo?.content;
        const stash = c?.stashes.find((s) => s.ref.oid === commit);
        const found = c?.commits.find((x) => x.id === commit);
        if (!repo || !c || (!found && !stash)) return refused('gone', 'this commit is not here');
        const byId = new Map(c.commits.map((x) => [x.id, x]));
        const [first = null, ...others] = found?.parents ?? [];
        const before = this.#reach(c, [first]);
        const view: CommitView = {
          id: commit,
          parents: (found?.parents ?? []).map((p) => ({ id: p, subject: byId.get(p)?.subject ?? '' })),
          subject: found?.subject ?? stash?.ref.message ?? '',
          body: found?.body ?? '',
          author: found?.author ?? SAM,
          coAuthors: coAuthorsOf(found?.body ?? '', found?.author ?? SAM),
          at: found?.at ?? stash?.ref.at ?? 0,
          committer: null,
          committedAt: found?.at ?? 0,
          files: found?.files ?? stash?.files ?? [],
          filesTruncated: false,
          broughtIn:
            others.length === 0 ? null : [...this.#reach(c, others)].filter((x) => !before.has(x)).length,
          inHead: this.#reach(c, [c.head]).has(commit),
          pushed: this.#reach(
            c,
            c.remoteBranches.map((b) => b.oid),
          ).has(commit),
          refs: [],
        };
        return ok(view);
      },
      gitRangeView: async (id, oldest, newest) => {
        await wait(25);
        const c = this.find(id)?.content;
        const byId = new Map((c?.commits ?? []).map((x) => [x.id, x]));
        if (!c || !byId.has(oldest) || !byId.has(newest)) return refused('gone', 'this commit is not here');
        // As git compares the newest with the parent of the oldest: what each did, oldest first.
        const run: Commit[] = [];
        for (let at = byId.get(newest); at; at = byId.get(at.parents[0] ?? '')) {
          run.unshift(at);
          if (at.id === oldest) break;
        }
        const files = filesOf(run).map((f) => f.entry);
        return ok<RangeView>({ oldest, newest, files, filesTruncated: false });
      },
      gitDiff: async (id, source, context) => {
        await wait(20);
        return at(id, (repo) => this.#diff(repo, source, context));
      },
      gitConflict: async (id, path) => {
        await wait(20);
        const repo = this.find(id);
        if (!repo) return refused('repoUnknown');
        if (!repo.content.files.some((f) => f.path === path && f.group === 'conflict'))
          return refused('gone', 'the file is in no conflict any more');
        const [current, incoming] = this.#sides(repo.content);
        return ok<ConflictView>(this.files.conflict(path, current, incoming));
      },
      gitBlame: async (id, path, rev, onPart) => {
        const slow = this.#world.flags.has('git-blame-slow');
        await wait(slow ? 400 : 40);
        const repo = this.find(id);
        if (!repo) return refused('repoUnknown');
        const c = repo.content;
        const untracked = c.files.some((f) => f.path === path && f.untracked);
        const from = rev ? c.commits.findIndex((x) => x.id === rev) : 0;
        const blame = untracked ? null : this.files.blame(id, path, c.commits.slice(Math.max(0, from)));
        if (!blame) return refused('notTracked', 'this file is not committed yet');
        // As git tells a file of a long history: a commit's lines at a time, the newest first.
        if (slow)
          for (const part of blameParts(blame)) {
            onPart?.onmessage?.(part);
            await wait(650);
          }
        return ok(blame);
      },
      gitInHead: async (id, path) => {
        await wait(10);
        return at(
          id,
          (repo) =>
            !repo.content.files.some(
              (f) => f.path === path && (f.untracked || (f.letter === 'A' && f.group === 'staged')),
            ),
        );
      },
      gitFileHistory: async (id, path, rev, skip) => {
        await wait(gitMockValues.historyMs);
        return at(id, (repo) =>
          this.files.history(path, repo.content.commits, rev ?? repo.content.head, skip),
        );
      },
      gitBlob: async (id, side) => {
        await wait(15);
        const kind = side.kind === 'index' ? 'index' : side.kind === 'head' ? 'head' : 'commit';
        const data = this.files.blob(id, side.path, kind);
        return data ? ok(data) : refused('gone', 'this side of the file is not there');
      },
      gitLocate: async (root, path) => {
        await wait(10);
        const project = root.replace(/^root-/u, '');
        if (project !== ATLAS && !this.elsewhere.has(project))
          return ok({ kind: 'state' as const, folder: { state: 'none' as const } });
        const key = path.toLowerCase();
        const inside = this.of(project)
          .filter(
            (r) =>
              r.view.kind !== 'worktree' &&
              (r.view.rel === '' || key.startsWith(`${r.view.rel.toLowerCase()}/`)),
          )
          .sort((a, b) => b.view.rel.length - a.view.rel.length)[0];
        if (!inside) return ok({ kind: 'state' as const, folder: this.#folder });
        const rel = inside.view.rel === '' ? path : path.slice(inside.view.rel.length + 1);
        return ok({ kind: 'found' as const, repo: inside.view.id, path: rel });
      },
      gitPrs: async (id) => {
        const { prs } = gitMockValues;
        if (prs === 'loading') await wait(60_000);
        return at(id, (repo): PrList => {
          if (prs === 'error')
            return {
              ...NO_PRS,
              state: { kind: 'failed', message: 'github.example.invalid could not be reached.' },
            };
          if (prs === 'signin') return { ...NO_PRS, state: { kind: 'signIn', host: 'GitHub' } };
          if (prs === 'scope')
            return { ...NO_PRS, label: 'mergeRequests', state: { kind: 'scope', host: 'GitLab' } };
          return prs === 'none' ? NO_PRS : repo.prs;
        });
      },
      gitAvatars: async (id, asks) => {
        await wait(40);
        // A repository on a connected host has Sam's picture there; Kim has none of their own.
        return at(id, (repo) => {
          const connected = repo.content.remotes.some((r) => r.hostId !== null);
          return asks.map((a) => ({
            email: a.email,
            image: connected && a.email === SAM.email ? SAM_PICTURE : null,
          }));
        });
      },
      gitPromptAnswer: async (asked, answer) => {
        this.#asking.get(asked)?.(answer);
        return ok(null);
      },
      gitOp: async (id, op, answer, channel) => {
        const repo = this.find(id);
        if (!repo) return refused('repoUnknown');
        const lines = op.op === 'stageLines' || op.op === 'unstageLines' || op.op === 'discardLines';
        if (lines && this.files.stale(id, op.source, op.rev)) {
          await wait(40);
          return refused('stale', 'the diff changed meanwhile');
        }
        return ok(await this.run(repo, op as GitOp, answer, (event) => channel.onmessage(event)));
      },
      gitOpCancel: async (op) => {
        this.#running.get(op)?.('cancelled');
        return ok(null);
      },
      gitOutput: async (op) => {
        const text = this.#outputs.get(op);
        return text === undefined ? refused('gone') : ok(text);
      },
      gitFirstBranch: async () => ok({ name: 'main', configured: true }),
      gitInit: async (_project, branch) => {
        await wait(150);
        this.#folder = { state: 'ok' };
        const main = atlas(this.#now);
        main.content = {
          ...main.content,
          branch: branch ?? 'main',
          head: null,
          commits: [],
          locals: [],
          remotes: [],
          remoteBranches: [],
          tags: [],
          stashes: [],
          worktrees: [],
        };
        main.prs = NO_PRS;
        this.repos.push(main);
        return ok(this.list());
      },
      gitTrustFolder: async (_project, path) => {
        await wait(150);
        this.#folder = { state: 'ok' };
        this.#trusted = [...new Set([...this.#trusted, path])];
        this.repos.push(atlas(this.#now));
        return ok(this.list());
      },
      gitTrustedFolders: async () => {
        await wait(80);
        return ok([...this.#trusted]);
      },
      gitUntrustFolder: async (_project, path) => {
        await wait(150);
        this.#trusted = this.#trusted.filter((p) => p !== path);
        return ok(this.list());
      },
      gitClone: async (_project, _url, _profile, channel) => {
        const id = ++this.#op;
        channel.onmessage({ kind: 'started', id, cancellable: true });
        for (const percent of [12, 45, 80]) {
          channel.onmessage({ kind: 'progress', phase: 'Receiving objects', percent, line: null });
          await wait(this.#world.flags.has('git-running') ? 60_000 : 250);
        }
        this.#folder = { state: 'ok' };
        const main = atlas(this.#now);
        this.repos.push(main);
        return ok({ kind: 'done' as const, detail: this.detail(main), refsMoved: true, note: null });
      },
      gitWatch: async (_project, channel) => {
        const id = ++this.#watch;
        this.#channels.set(id, channel.onmessage);
        return ok(id);
      },
      gitUnwatch: async (id) => {
        this.#channels.delete(id);
        return ok(null);
      },
      gitWorktreeCheck: async (repo, path) => {
        await wait(120);
        return at(repo, (r) => this.#removal(r, path));
      },
    });
  }
}

export const git: MockArea = {
  flags: {
    'git-repos': 'six repositories in the first project of the picture',
    'git-long-names':
      'with git-repos: billing-sdk is tenants-service-api on 10313-sitemap-index-alerts, docs-site hermes-infrastructure-archived',
    'git-partial': 'the look through the folder stopped before it found every repository',
    'git-none': 'no repository in the folder',
    'git-nested': 'the folder is no repository and holds five in its subfolders',
    'git-nested=one': 'the folder is no repository and holds one in a subfolder',
    'git-foreign': 'the folder belongs to another Windows user',
    'git-trusted-folder': 'a folder of another Windows user in the project is trusted for Monolith’s git',
    'git-load': 'the folder is being looked through',
    'git-bare': 'a bare repository',
    'git-damaged': 'a damaged repository',
    'git-gone': 'the folder is gone',
    'git-refused': 'the workspace guard refuses the folder',
    'git-nogit': 'Git is not installed',
    'git-oldgit': 'Git is too old',
    'git-unreadable': 'the state of the repository cannot be read',
    'git-local': 'a repository without a remote',
    'git-clean': 'no changes',
    'git-stash-head': 'the stash was made on HEAD',
    'git-head-under': 'HEAD on a branch a commit under main, the stash made on main',
    'git-staged': 'everything is staged',
    'git-conflict': 'a merge with conflicts',
    'git-rebase': 'a rebase with conflicts',
    'git-detached': 'a detached HEAD',
    'git-unborn': 'no commit yet',
    'git-behind': 'the upstream has commits',
    'git-fetch-brings': 'a fetch brings two commits for HEAD’s branch',
    'git-stash-orphan': 'a second stash, made on a commit of a branch deleted since',
    'git-rewritten': 'the branch was rewritten after a push',
    'git-submodules': 'a submodule is behind',
    'git-undo': 'there is something to undo',
    'git-undo-pushed': 'the commit Undo would take back is pushed',
    'git-undo-changed': 'the files changed since the step Undo and Redo would take back',
    'git-running': 'operations go on until they are cancelled',
    'git-slow': 'operations take a second and a half, as over a slow network, and go well',
    'git-graph-load': 'the history is on its way',
    'git-graph-failed': 'the history cannot be read',
    'git-filter-slow': 'Find’s filter of the commits does not answer',
    'git-blame-slow':
      'Blame’s answer takes 3 s and comes a commit at a time, as git’s on a file of a long history',
    'git-big': '20 000 commits',
    'git-graph-cut':
      '23 000 commits; the core cuts the second page off after its first rows, the rest of them come after its answer',
    'git-history': 'the atlas has 32 months of history before its last two days, some days without commits',
    'git-lanes': 'an octopus merge of fourteen branches: more lanes than their column has room for',
    'git-many': '3 000 changed files',
    'git-split': '349 files not staged and 5 staged, as in a large app; some of long names in deep folders',
    'git-worktree': 'the open chat runs in a worktree',
    'git-worktree-crowd': 'with git-worktree: every chat runs in it, and a tag stands at its branch’s commit',
    'git-worktree-gone': 'the folder of the worktree that has task/portability is gone (git still counts it)',
    'git-diff-states': 'a changed picture, a binary file and a submodule among the changes',
    'git-refs-many': '150 branches, 300 remote branches, 16 more worktrees and 400 tags',
    'git-diff-big': 'the change of session.rs is 20 000 lines long',
    'git-diff-code': 'the change of session.rs is code of every kind, a comment and a string over two lines',
    'git-merge-agent':
      'the merge of the usage ring is an agent’s: “Merge branch …: what it brought”, of a branch gone since',
    'git-identity-own': 'the repository commits as Git says, as nobody of the Git profiles',
    'git-identity-none': 'Git has no name or e-mail for the repository',
    'git-identity-drift': 'something else changed the profile written into the repository',
  },
  init: (world) => {
    gitMockValues.error = '';
    gitMockValues.need = '';
    gitMockValues.prs = '';
    gitMockValues.prompt = '';
    gitMockValues.remotes = '';
    gitMockValues.historyMs = 30;
    if (!world.flags.has('ref')) {
      // No repository is read here; the worktree flags' project has one (dev/mocks/worktrees.ts).
      useGitApi(
        world.paths(
          fakeGitApi({
            gitRepos: (project) =>
              ok({
                folder: { state: repositoryProject(world, project) ? 'ok' : 'none' },
                repos: [],
                scanning: false,
                partial: false,
              }),
          }),
        ),
      );
      return;
    }
    const mock = new MockGit(world);
    running = mock;
    const api = mock.api();
    const none = () => ok({ folder: { state: 'none' as const }, repos: [], scanning: false, partial: false });
    // The first project has them, and billing-api one (`tabs`).
    const git: GitApi = {
      ...api,
      gitRepos: (project, rescan) =>
        project === ATLAS || mock.elsewhere.has(project) ? api.gitRepos(project, rescan) : none(),
    };
    useGitApi(world.paths(world.flags.has('slow') ? slowly(git) : git));
  },
  reference: (world) => {
    if (world.flags.has('git-worktree')) {
      const all = world.flags.has('git-worktree-crowd');
      world.chats = world.chats.map((c) => (all || c.id === 'done' ? { ...c, worktreeId: GIT_HUNKS.id } : c));
    }
  },
};
