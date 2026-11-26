// DEV ONLY. The permission rules of the accounts' settings files (Settings, Permissions): kept in memory
// for the page, taken out and put back as the core does it. Nothing here is real data; paths use
// placeholders.

import { placeKey } from '$lib/permissions/model';
import type {
  FileProblem,
  RuleBehavior,
  RuleRow,
  RulesView,
  SettingsPlace,
  ToolScopeKind,
} from '$lib/runtime/types';
import { fail, ok, wait, type MockArea } from './registry';
import type { MockWorld } from './world';

interface MockFile {
  place: SettingsPlace;
  kind: ToolScopeKind;
  label: string;
  path: string;
  etag: number;
  lists: Record<RuleBehavior, string[]>;
}

const LISTS: readonly RuleBehavior[] = ['allow', 'ask', 'deny'];
const none = (): MockFile['lists'] => ({ allow: [], ask: [], deny: [] });

/** The files of an account, the organization's first, then its own, then the projects' by name. */
function filesOf(world: MockWorld): MockFile[] {
  const f = world.flags;
  const file = (
    place: SettingsPlace,
    kind: ToolScopeKind,
    label: string,
    path: string,
    lists: Partial<MockFile['lists']>,
  ): MockFile => ({ place, kind, label, path, etag: 1, lists: { ...none(), ...lists } });
  const account = file(
    { kind: 'user' },
    'user',
    '',
    'C:\\Users\\<user>\\AppData\\Local\\Monolith-dev\\profiles\\personal\\claude\\settings.json',
    {
      allow: ['Read(//c/Users/<user>/notes/**)'],
      ask: ['Bash(git push:*)'],
      deny: ['Bash(rm -rf:*)'],
    },
  );
  const of = (index: number, name: 'settings.json' | 'settings.local.json', lists: MockFile['lists']) => {
    const project = world.projects[index];
    if (!project) return [];
    const local = name === 'settings.local.json';
    return [
      file(
        { kind: local ? 'local' : 'project', projectId: project.id },
        local ? 'local' : 'project',
        project.name,
        `${project.path}\\.claude\\${name}`,
        lists,
      ),
    ];
  };
  const last = world.projects.length - 1;
  const files = [
    account,
    ...of(0, 'settings.json', { ...none(), deny: ['Read(./.env)'] }),
    ...of(0, 'settings.local.json', { ...none(), allow: ['Bash(cargo test:*)'] }),
    ...of(last, 'settings.local.json', { ...none(), allow: ['Bash(pnpm:*)'] }),
  ];
  if (f.has('rules-none')) for (const one of files) one.lists = none();
  if (f.has('rules-hidden'))
    account.lists.allow.push(
      'Bash(echo safe\u202etxt.exe)',
      'WebFetch(domain:docs.example.com)',
      'mcp__issue-tracker__search_issues',
      'Skill(release-notes)',
      `Bash(${'node scripts/check.mjs --every --single --file '.repeat(6)}:*)`,
    );
  if (!f.has('rules-managed')) return files;
  const managed = file(
    { kind: 'managed', index: 0 },
    'managed',
    '',
    'C:\\Program Files\\ClaudeCode\\managed-settings.json',
    {
      allow: ['WebFetch(domain:docs.example.com)'],
      deny: ['Bash(curl:*)'],
    },
  );
  return [managed, ...files];
}

function problemsOf(world: MockWorld): FileProblem[] {
  if (!world.flags.has('rules-problem')) return [];
  const [first, second] = world.projects;
  const out: FileProblem[] = [
    {
      file: { kind: 'user' },
      scope: { kind: 'user', projectId: null, label: '' },
      place: 'C:\\Users\\<user>\\AppData\\Local\\Monolith-dev\\profiles\\personal\\claude\\settings.json',
      code: 'settingsLink',
      line: null,
    },
  ];
  if (first)
    out.push({
      file: { kind: 'project', projectId: first.id },
      scope: { kind: 'project', projectId: first.id, label: first.name },
      place: `${first.path}\\.claude\\settings.json`,
      code: 'settingsInvalid',
      line: 12,
    });
  if (second)
    out.push({
      file: { kind: 'local', projectId: second.id },
      scope: { kind: 'local', projectId: second.id, label: second.name },
      place: `${second.path}\\.claude\\settings.local.json`,
      code: 'settingsBusy',
      line: null,
    });
  return out;
}

/** The core's side of one page. */
class MockRules {
  readonly #world: MockWorld;
  readonly #files = new Map<string, MockFile[]>();
  readonly #gone = new Map<string, { file: MockFile; list: RuleBehavior; index: number; raw: string }>();
  #number = 0;
  #changed = false;

  constructor(world: MockWorld) {
    this.#world = world;
  }

  files(profileId: string): MockFile[] {
    const known = this.#files.get(profileId) ?? filesOf(this.#world);
    this.#files.set(profileId, known);
    const unread = new Set(problemsOf(this.#world).map((p) => placeKey(p.file)));
    return known.filter((f) => !unread.has(placeKey(f.place)));
  }

  view(profileId: string): RulesView {
    const managedOnly = this.#world.flags.has('rules-managed');
    const rows = this.files(profileId).flatMap((file) =>
      LISTS.flatMap((list) =>
        file.lists[list].map((raw, index): RuleRow => ({
          file: file.place,
          list,
          index,
          raw,
          scope: {
            kind: file.kind,
            projectId: 'projectId' in file.place ? file.place.projectId : null,
            label: file.label,
          },
          place: file.path,
          etag: file.kind === 'managed' ? '' : String(file.etag),
          locked: file.kind === 'managed',
          inEffect: file.kind === 'managed' || !managedOnly,
        })),
      ),
    );
    return {
      rows,
      problems: problemsOf(this.#world),
      managedOnly,
      truncated: this.#world.flags.has('rules-many'),
    };
  }

  /** Once, another program writes the file first. */
  meanwhile(file: MockFile): void {
    if (!this.#world.flags.has('rules-changed') || this.#changed) return;
    this.#changed = true;
    file.etag += 1;
  }

  remove(file: MockFile, list: RuleBehavior, index: number, raw: string): { etag: string; undo: string } {
    file.lists[list].splice(index, 1);
    file.etag += 1;
    const undo = `rule-${++this.#number}`;
    this.#gone.set(undo, { file, list, index, raw });
    return { etag: String(file.etag), undo };
  }

  restore(undo: string): { before: string; etag: string; index: number } | null {
    const gone = this.#gone.get(undo);
    if (!gone) return null;
    this.#gone.delete(undo);
    const rules = gone.file.lists[gone.list];
    const index = Math.min(gone.index, rules.length);
    rules.splice(index, 0, gone.raw);
    const before = String(gone.file.etag);
    gone.file.etag += 1;
    return { before, etag: String(gone.file.etag), index };
  }
}

export const rules: MockArea = {
  flags: {
    'rules-none': 'the settings files have no permission rules',
    'rules-slow': 'the settings files are read for ever',
    'rules-refused': 'the rules cannot be read',
    'rules-problem': 'settings files that cannot be read: a link, not JSON, open in another program',
    'rules-managed': 'the organization has rules and allows only its own',
    'rules-hidden': 'rules of every form, one with a hidden character and one that does not fit',
    'rules-many': 'there are more rules than are listed',
    'rules-changed': 'the first click finds that another program changed the file',
    'rules-read-only': 'the settings files are marked read-only',
  },
  runtime: (world) => {
    const core = new MockRules(world);
    return {
      permissions: {
        list: async (profileId) => {
          if (world.flags.has('rules-slow')) await new Promise(() => undefined);
          await wait(60);
          if (world.flags.has('rules-refused')) return fail('', 'the database is locked', 'storage');
          return ok(core.view(profileId));
        },
        remove: async (profileId, rule, confirmed) => {
          await wait(60);
          const own = world.viewOf(profileId)?.profile.homeDir === null;
          if (own && !confirmed) return fail('ownSetup', 'confirm it first');
          const file = core.files(profileId).find((f) => placeKey(f.place) === placeKey(rule.file));
          if (!file || file.kind === 'managed') return fail('managed', 'your organization set it');
          if (world.flags.has('rules-read-only'))
            return fail('settingsReadOnly', 'the file is marked read-only');
          core.meanwhile(file);
          if (String(file.etag) !== rule.etag)
            return fail('settingsChanged', 'the file changed; nothing was written');
          if (file.lists[rule.list][rule.index] !== rule.raw)
            return fail('notFound', 'it is not there any more');
          return ok(core.remove(file, rule.list, rule.index, rule.raw));
        },
        restore: async (_profileId, undo) => {
          await wait(60);
          const back = core.restore(undo);
          return back ? ok(back) : fail('notFound', 'it is not there any more');
        },
        showFile: async (_profileId, file) => {
          if (!('projectId' in file)) return fail('notShown', 'the folder could not be opened', 'platform');
          const project = world.project(file.projectId);
          return project
            ? ok({
                root: {
                  id: 'mock-root',
                  kind: 'project',
                  name: project.name,
                  path: project.path,
                  readOnly: false,
                  isFile: false,
                  fileBase: '',
                  thumbBase: '',
                },
                path: file.kind === 'local' ? '.claude/settings.local.json' : '.claude/settings.json',
              })
            : fail('notFound', 'it is not there any more');
        },
      },
    };
  },
};
