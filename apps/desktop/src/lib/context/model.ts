// What the Context panel's Loaded page shows: pure functions over
// what the chat's CLI reported (init, `mcp_status`, the context report, hook runs), what the
// settings files say (`ContextFiles`) and what the chat turned off. Nothing here acts or reaches the
// runtime; the words come from the caller's `t`.

import type {
  ContextReport,
  ExtensionChoices,
  HookOutcome,
  LoadedInit,
  McpServer,
  McpServerView,
  SessionCatalog,
} from '$lib/chat/events';
import { isConnector, serverRows } from '$lib/extensions/model';
import type { ContextFileProblem, ContextFiles, ContextHook, ToolScope } from '$lib/ipc/bindings';
import type { SessionListItem } from '$lib/ipc/client';
import type { MarkState, Tone } from '@monolith/design-system';
import type { PanelContext, PanelMark } from '$lib/components/shell/registry';
import { baseName, clock, hookTime, logClock, seconds, share, type Translate } from './format';

/** A row's sign: a problem's, or none. */
export type RowMark = Extract<MarkState, 'failed' | 'needsYou' | 'none'>;

/**
 * One row of a group: what `ItemRow` draws. Only a problem is marked; a state that differs from
 * the usual one has its word; the usual one has neither, and its name is said to a screen reader.
 */
export interface Row {
  /** `server:<name>`, `skill:<name>`, `hook:<id>`, `plugin:<id>`, `file:<path>`, `agent:<name>`. */
  key: string;
  name: string;
  source: string | null;
  /**
   * A problem, which also marks its group's head while the group is folded: `failed` has its red
   * dot at the row's end, `needsYou` its word in amber. Every other state is `none`.
   */
  mark: RowMark;
  /** The word of a state that differs from the usual one. */
  status: { text: string; tone: Tone } | null;
  /** The name of a state no word or sign shows: unseen, in the row's accessible name. */
  unseen: string | null;
}

/** A state shown by its word alone. */
const word = (text: string): Pick<Row, 'mark' | 'status' | 'unseen'> => ({
  mark: 'none',
  status: { text, tone: 'muted' },
  unseen: null,
});
/** The usual state: nothing shows, its name is said. */
const usual = (name: string): Pick<Row, 'mark' | 'status' | 'unseen'> => ({
  mark: 'none',
  status: null,
  unseen: name,
});
/** A failure: its red dot, which names it. */
const FAILED: Pick<Row, 'mark' | 'status' | 'unseen'> = { mark: 'failed', status: null, unseen: null };

/** A key/value line of a detail (`KeyValues`). */
export interface KeyValue {
  key: string;
  value: string;
  tone?: Tone;
  mono?: boolean;
  /** Free text (why something failed): it wraps and is never cut; names, paths and commands are. */
  wrap?: boolean;
}

// ---- Sources ----

/** Where a thing comes from, as a word; an unknown source as written. */
export function sourceWord(
  source: string | null | undefined,
  t: Translate,
  name?: string | null,
): string | null {
  switch (source ?? null) {
    case null:
    case '':
      return null;
    case 'user':
    case 'userSettings':
      return t('ctx.source.account');
    case 'project':
    case 'projectSettings':
      return t('ctx.source.project');
    case 'local':
    case 'localSettings':
      return t('ctx.source.local');
    case 'plugin':
      return name ? t('ctx.source.plugin', { name }) : 'plugin';
    case 'claudeai':
      return t('ctx.source.connector');
    case 'managed':
    case 'enterprise':
    case 'policySettings':
      return t('ctx.source.organization');
    case 'dynamic':
    case 'flag':
    case 'flagSettings':
    case 'cliArg':
      return t('ctx.source.chat');
    case 'agent':
      return name ? t('ctx.source.agent', { name }) : 'agent';
    case 'builtin':
    case 'built-in':
    case 'bundled':
      return t('ctx.source.builtin');
    default:
      return source ?? null;
  }
}

/** A settings layer as a word: `project`, `plugin ui-kit`. */
export function scopeWord(scope: ToolScope, t: Translate): string {
  switch (scope.kind) {
    case 'user':
      return t('ctx.source.account');
    case 'project':
      return t('ctx.source.project');
    case 'local':
      return t('ctx.source.local');
    case 'managed':
      return t('ctx.source.organization');
    case 'plugin':
      return t('ctx.source.plugin', { name: scope.label });
  }
}

/** `plugin:<p>:<name>` (a plugin's server) as its own name and its plugin. */
function pluginServer(name: string): { name: string; plugin: string } | null {
  const m = /^plugin:([^:]+):(.+)$/u.exec(name);
  return m ? { plugin: m[1] as string, name: m[2] as string } : null;
}

// ---- MCP servers ----

export type ServerState =
  | 'connected'
  | 'needsAuth'
  | 'pending'
  | 'failed'
  | 'offHere'
  | 'offNext'
  | 'onNext'
  | 'offSettings'
  | 'offProject'
  | 'other';

export interface ServerItem extends Row {
  /** The name the CLI knows it by (`plugin:ui-kit:design-bridge`). */
  server: string;
  state: ServerState;
  /** The CLI's own status word. */
  status_: string;
  view: McpServerView | null;
  connector: boolean;
  remote: boolean;
  /** Set by the organization: its buttons are disabled. */
  locked: boolean;
}

export interface ServerInput {
  initServers: readonly McpServer[];
  part: { initAt: number; servers: readonly McpServerView[] | null; serversAt: number | null };
  /** What the chat turned off, and what its running process was launched with. */
  choices: ExtensionChoices;
  launched: ExtensionChoices;
  running: boolean;
  files: ContextFiles | null;
}

const OFF: ReadonlySet<ServerState> = new Set(['offHere', 'offNext', 'onNext', 'offSettings', 'offProject']);
export const serverIsOff = (state: ServerState): boolean => OFF.has(state);

function serverLook(
  state: ServerState,
  status: string,
  t: Translate,
): Pick<Row, 'mark' | 'status' | 'unseen'> {
  switch (state) {
    case 'connected':
      return usual(t('ctx.server.connected'));
    // Its words in amber, no dot: they say what to do.
    case 'needsAuth':
      return {
        mark: 'needsYou',
        status: { text: t('ctx.word.signInAgain'), tone: 'attention' },
        unseen: null,
      };
    case 'pending':
      return word(t('ctx.word.starting'));
    // Its red mark says it failed; its detail says why.
    case 'failed':
      return FAILED;
    case 'other':
      return word(status);
    default:
      return word(t('ctx.word.off'));
  }
}

/** The MCP servers group: CLI order, the servers that are off last. */
export function serverItems(input: ServerInput, t: Translate): ServerItem[] {
  const { choices, launched, running, files } = input;
  const inSettings = new Map((files?.serversOff ?? []).map((s) => [s.name, s.scope]));
  const item = (
    server: string,
    status: string,
    source: string | null,
    view: McpServerView | null,
  ): ServerItem => {
    const chosen = Object.hasOwn(choices.serversOff, server);
    const wasOff = Object.hasOwn(launched.serversOff, server);
    let state: ServerState;
    if (chosen) state = running && !wasOff && status !== 'disabled' ? 'offNext' : 'offHere';
    else if (wasOff && running) state = 'onNext';
    else if (status === 'connected') state = 'connected';
    else if (status === 'needs-auth') state = 'needsAuth';
    else if (status === 'pending') state = 'pending';
    else if (status === 'failed') state = 'failed';
    else if (status === 'disabled') state = inSettings.has(server) ? 'offSettings' : 'offProject';
    else state = 'other';
    const plugin = pluginServer(server);
    const remote = view !== null && view.origin !== null && view.program === null;
    return {
      key: `server:${server}`,
      server,
      name: plugin?.name ?? server,
      source: plugin ? t('ctx.source.plugin', { name: plugin.plugin }) : sourceWord(source, t),
      state,
      status_: status,
      view,
      connector: isConnector({ source, transport: view?.transport ?? null }),
      remote,
      locked: source === 'managed' || source === 'enterprise',
      ...serverLook(state, status, t),
    };
  };
  const rows = serverRows(input.initServers, input.part).map((r) => item(r.name, r.status, r.source, r.view));
  for (const [name, project] of Object.entries(choices.serversOff))
    if (!rows.some((r) => r.server === name))
      rows.push(item(name, 'disabled', project ? 'project' : null, null));
  for (const [name, scope] of inSettings)
    if (!rows.some((r) => r.server === name)) {
      const row = item(name, 'disabled', null, null);
      rows.push({ ...row, source: scopeWord(scope, t) });
    }
  return [...rows.filter((r) => !serverIsOff(r.state)), ...rows.filter((r) => serverIsOff(r.state))];
}

/** What a server's detail offers: the left button and the right one. */
export interface ServerButtons {
  left: 'reconnect' | 'signIn' | 'restart' | 'turnOnHere' | 'turnOn' | null;
  right: 'turnOffHere' | null;
}

export function serverButtons(item: ServerItem): ServerButtons {
  const off = { right: null } as const;
  switch (item.state) {
    case 'connected':
      return { left: 'reconnect', right: 'turnOffHere' };
    case 'needsAuth':
      return { left: 'signIn', right: 'turnOffHere' };
    case 'failed':
      return { left: 'restart', right: 'turnOffHere' };
    case 'pending':
    case 'other':
    case 'onNext':
      return { left: null, right: 'turnOffHere' };
    case 'offHere':
    case 'offNext':
      return { left: 'turnOnHere', ...off };
    case 'offProject':
      return { left: 'turnOn', ...off };
    case 'offSettings':
      return { left: null, ...off };
  }
}

/** Whether a button needs the chat's process (the others are the chat's own choices). */
export const needsProcess = (button: ServerButtons['left']): boolean =>
  button === 'reconnect' || button === 'restart' || button === 'turnOn' || button === 'signIn';

const SERVER_STATE: Readonly<Record<Exclude<ServerState, 'failed' | 'other'>, Parameters<Translate>[0]>> = {
  connected: 'ctx.server.connected',
  needsAuth: 'ctx.server.signIn',
  pending: 'ctx.server.starting',
  offHere: 'ctx.server.offHere',
  offNext: 'ctx.server.offNext',
  onNext: 'ctx.server.onNext',
  offSettings: 'ctx.server.offSettings',
  offProject: 'ctx.server.offProject',
};

/** What a local server runs: the whole line when every argument is safe. */
export function commandText(view: McpServerView, t: Translate): string | null {
  if (!view.program) return null;
  if (view.args) return [view.program, ...view.args].join(' ');
  const program = view.script ? `${view.program} ${view.script}` : view.program;
  const count = view.argCount ?? 0;
  if (count === 0) return program;
  return count === 1 ? t('ctx.command.arg', { program }) : t('ctx.command.args', { program, count });
}

/** The key/value lines of a server's detail. */
export function serverDetail(item: ServerItem, t: Translate): KeyValue[] {
  const program = t('ctx.program');
  const view = item.view;
  const out: KeyValue[] = [];
  if (item.state === 'failed') {
    const code = view?.failure?.exitCode ?? null;
    out.push({
      key: t('ctx.key.state'),
      value: code === null ? t('ctx.server.failed') : t('ctx.server.failedCode', { code }),
      tone: 'error',
    });
    const why = view?.failure?.reason ?? null;
    out.push({ key: t('ctx.key.why'), value: why ?? t('ctx.server.noReason', { program }), wrap: true });
  } else {
    const value = item.state === 'other' ? item.status_ : t(SERVER_STATE[item.state]);
    const tone: Tone = item.state === 'connected' ? 'ok' : item.state === 'needsAuth' ? 'attention' : 'fg';
    out.push({ key: t('ctx.key.state'), value, tone });
  }
  if (item.state === 'connected' && view?.connectedAt) {
    const time = clock(view.connectedAt);
    const value =
      view.startedInMs !== null
        ? t('ctx.server.sinceStarted', { time, duration: seconds(view.startedInMs) })
        : t('ctx.server.since', { time });
    out.push({ key: t('ctx.key.running'), value });
  }
  if (!view || item.connector) return out;
  // Names and their "none" alike in mono, as drawn.
  const none = t('ctx.none');
  if (item.remote) {
    if (view.origin) out.push({ key: t('ctx.key.address'), value: view.origin, mono: true });
    const headers = view.headerNames.join(', ');
    out.push({ key: t('ctx.key.headers'), value: headers || none, mono: true });
  } else {
    const command = commandText(view, t);
    if (command) out.push({ key: t('ctx.key.command'), value: command, mono: true });
    const env = view.envNames.join(', ');
    out.push({ key: t('ctx.key.variables'), value: env || none, mono: true });
  }
  return out;
}

// ---- Calls of a conversation ----

type Item = { kind: string };

/** Every item of a timeline, nested ones (subagents, forked skills) included. */
export function* walk(items: readonly Item[]): Generator<Item> {
  for (const item of items) {
    yield item;
    const children = (item as { children?: readonly Item[] }).children;
    if (children?.length) yield* walk(children);
  }
}

interface ToolLike {
  kind: 'tool';
  name: string;
  input: unknown;
  durationMs: number | null;
  phase: string;
}

/** Finished calls by their qualified name: how many, and how long they took in all. */
export function toolCalls(items: readonly Item[]): Map<string, { count: number; ms: number }> {
  const out = new Map<string, { count: number; ms: number }>();
  for (const item of walk(items)) {
    if (item.kind !== 'tool') continue;
    const tool = item as unknown as ToolLike;
    if (tool.phase === 'running' || tool.durationMs === null || !tool.name.startsWith('mcp__')) continue;
    const was = out.get(tool.name) ?? { count: 0, ms: 0 };
    out.set(tool.name, { count: was.count + 1, ms: was.ms + tool.durationMs });
  }
  return out;
}

export interface ToolLine {
  name: string;
  writes: boolean;
  /** `2 × 0.4 s`; empty without a call. */
  calls: string;
}

/** A server's tools: reads or writes, and its calls in this conversation. */
export function toolLines(
  view: McpServerView | null,
  calls: ReadonlyMap<string, { count: number; ms: number }>,
  t: Translate,
): ToolLine[] {
  return (view?.tools ?? []).map((tool) => {
    const used = calls.get(tool.qualified);
    return {
      name: tool.name,
      writes: tool.readOnly !== true,
      calls: used ? t('ctx.tool.calls', { count: used.count, duration: seconds(used.ms / used.count) }) : '',
    };
  });
}

// ---- Skills ----

export type SkillState = 'loaded' | 'available' | 'offHere' | 'offSettings';

export interface SkillItem extends Row {
  /** The name the CLI knows it by. */
  skill: string;
  state: SkillState;
  path: string | null;
  tokens: number | null;
  /** `skillOverrides` reaches it: not a plugin's, not a synced one. */
  switchable: boolean;
  /** Built into Claude Code: it has no file of its own. */
  builtIn: boolean;
}

export interface SkillInput {
  init: LoadedInit | null;
  report: ContextReport | null;
  used: ReadonlySet<string>;
  choices: ExtensionChoices;
  files: ContextFiles | null;
}

const SYNCED = 'anthropic-skills';
/** Order among the skills that are not loaded: project, account, plugin, built in, the rest. */
const RANK: Readonly<Record<string, number>> = {
  projectSettings: 1,
  userSettings: 2,
  synced: 2,
  plugin: 3,
  'built-in': 4,
  builtin: 4,
  bundled: 4,
};

function splitName(name: string): { short: string; prefix: string | null } {
  const at = name.indexOf(':');
  return at > 0 ? { short: name.slice(at + 1), prefix: name.slice(0, at) } : { short: name, prefix: null };
}

/** The Skills group: loaded, then project, account, plugin, built in (by name), off last. */
export function skillItems(input: SkillInput, t: Translate): SkillItem[] {
  // A plugin's skill is `plugin:name` in init and `name` with its plugin in the report.
  const report = new Map(
    (input.report?.skills.items ?? []).map((s) => [
      s.pluginName && !s.name.includes(':') ? `${s.pluginName}:${s.name}` : s.name,
      s,
    ]),
  );
  const names = new Set([...(input.init?.skills ?? []), ...report.keys()]);
  const offHere = new Set(input.choices.skillsOff);
  const settingsScope = new Map((input.files?.skillsOff ?? []).map((s) => [s.name, s.scope]));
  const offSettings = new Set(settingsScope.keys());
  for (const name of [...offHere, ...offSettings]) names.add(name);
  const out: (SkillItem & { rank: number })[] = [];
  for (const skill of names) {
    const entry = report.get(skill);
    const { short, prefix } = splitName(skill);
    let source: string;
    if (prefix === SYNCED) source = 'synced';
    else if (prefix) source = 'plugin';
    else source = entry?.source ?? '';
    const plugin = entry?.pluginName ?? (prefix && prefix !== SYNCED ? prefix : null);
    const off = settingsScope.get(skill);
    const from =
      !entry && !prefix && off
        ? scopeWord(off, t)
        : source === 'synced'
          ? t('ctx.source.account')
          : source === 'plugin'
            ? plugin
              ? t('ctx.source.plugin', { name: plugin })
              : null
            : sourceWord(source || null, t);
    const state: SkillState = offHere.has(skill)
      ? 'offHere'
      : offSettings.has(skill)
        ? 'offSettings'
        : input.used.has(skill) || input.used.has(short)
          ? 'loaded'
          : 'available';
    // Available is the usual state: loaded and off have their words.
    const look =
      state === 'available'
        ? usual(t('ctx.word.available'))
        : word(t(state === 'loaded' ? 'ctx.word.loaded' : 'ctx.word.off'));
    out.push({
      key: `skill:${skill}`,
      skill,
      name: short,
      source: from,
      ...look,
      state,
      path: entry?.path ?? null,
      tokens: entry ? entry.tokens : null,
      switchable: source !== 'plugin' && source !== 'synced',
      builtIn: source === 'built-in' || source === 'builtin' || source === 'bundled',
      rank: state === 'loaded' ? 0 : state === 'available' ? (RANK[source] ?? 5) : 9,
    });
  }
  return out
    .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name))
    .map(({ rank, ...item }) => (void rank, item));
}

/** The skills this conversation used: `Skill` calls, and a typed `/name` of a known skill. */
export function usedSkills(items: readonly Item[], known: Iterable<string>): Set<string> {
  const names = new Set<string>();
  for (const n of known) names.add(splitName(n).short);
  const out = new Set<string>();
  for (const item of walk(items)) {
    if (item.kind === 'tool') {
      const tool = item as unknown as ToolLike;
      const skill = (tool.input as { skill?: unknown } | null)?.skill;
      if (tool.name === 'Skill' && typeof skill === 'string') out.add(skill);
    } else if (item.kind === 'user') {
      const m = /^\/([\w:.-]+)/u.exec((item as unknown as { text: string }).text ?? '');
      const name = m ? splitName(m[1] as string).short : null;
      if (name && names.has(name)) out.add(name);
    }
  }
  return out;
}

export function skillDetail(item: SkillItem, t: Translate): KeyValue[] {
  const STATE: Record<SkillState, Parameters<Translate>[0]> = {
    loaded: 'ctx.skill.loaded',
    available: 'ctx.skill.available',
    offHere: 'ctx.skill.offHere',
    offSettings: 'ctx.skill.offSettings',
  };
  // Where it comes from stands in its row already. The CLI names the file of a skill that has one,
  // where it answers on its own stdio (its detail's button opens it); a built-in skill has none.
  const out: KeyValue[] = [{ key: t('ctx.key.state'), value: t(STATE[item.state]) }];
  if (item.path) out.push({ key: t('ctx.key.file'), value: item.path, mono: true });
  else if (item.builtIn)
    out.push({
      key: t('ctx.key.file'),
      value: t('ctx.skill.noFile', { program: t('ctx.program') }),
      tone: 'muted',
    });
  if (item.tokens !== null) out.push({ key: t('ctx.key.inContext'), value: share(item.tokens) });
  return out;
}

// ---- Instructions ----

export interface FileItem extends Row {
  path: string;
  tokens: number;
  title: string;
}

/** The Instructions group: the memory files of the latest context report. */
export function instructionItems(report: ContextReport | null, t: Translate): FileItem[] | null {
  if (!report) return null;
  return report.memoryFiles.map((f) => {
    const parts = f.path.split(/[\\/]/u);
    const at = parts.lastIndexOf('.claude');
    const name = at >= 0 && at < parts.length - 1 ? parts.slice(at + 1).join('/') : baseName(f.path);
    const type = f.type.toLowerCase();
    const source =
      type === 'user'
        ? t('ctx.source.yourAccount')
        : type === 'managed' || type === 'policy'
          ? t('ctx.source.organization')
          : at >= 0
            ? '.claude'
            : parts.slice(0, -1).join('\\') || null;
    return {
      key: `file:${f.path}`,
      path: f.path,
      tokens: f.tokens,
      name,
      source,
      mark: 'none',
      status: null,
      unseen: null,
      title: t('ctx.file.title', { path: f.path, tokens: share(f.tokens) }),
    };
  });
}

// ---- Hooks ----

/** One run of a hook, as the chat's events said (never what it printed). */
export interface HookRun {
  /** The CLI's id of the run. */
  id: string;
  event: string;
  /** `PreToolUse:Write`. */
  name: string;
  outcome: HookOutcome;
  exitCode: number | null;
  startedAt: number;
  durationMs: number | null;
  /** The process it ran in (the chat's count of starts). */
  process: number;
  order: number | null;
}

export type HookState = 'success' | 'failed' | 'blocked' | 'cancelled' | 'never' | 'off';

export interface HookItem extends Row {
  hook: ContextHook | null;
  state: HookState;
  last: HookRun | null;
  /** The event and its value, for a run whose hook is not in the files (`PreToolUse Write`). */
  event: string;
}

/** What a run was about: the part of its name after the event (`Write`). */
function runValue(run: Pick<HookRun, 'event' | 'name'>): string {
  return run.name.startsWith(`${run.event}:`) ? run.name.slice(run.event.length + 1) : '';
}

/**
 * Whether a matcher matches a value. A matcher is a literal, `|` alternatives of literals, or a
 * pattern; patterns are read only in a safe subset (`.*`, `^`, `$`, literals), never run as a
 * regular expression, and any other pattern counts as a match.
 */
export function matches(matcher: string | null | undefined, value: string): boolean {
  const m = (matcher ?? '').trim();
  if (m === '' || m === '*' || m === '.*') return true;
  return m.split('|').some((alt) => {
    const a = alt.trim().replace(/^\^/u, '').replace(/\$$/u, '');
    if (/^[\w.-]+$/u.test(a) && !a.includes('.*')) return a === value;
    const parts = a.split('.*');
    if (parts.some((p) => !/^[\w-]*$/u.test(p))) return true;
    let at = 0;
    for (const [i, part] of parts.entries()) {
      if (i === 0) {
        if (!value.startsWith(part)) return false;
        at = part.length;
      } else if (i === parts.length - 1) {
        if (!value.slice(at).endsWith(part)) return false;
      } else {
        const found = value.indexOf(part, at);
        if (found < 0) return false;
        at = found + part.length;
      }
    }
    return true;
  });
}

/** A burst: runs of one process and name that start within this of its first. */
const BURST_MS = 1000;

/**
 * Which configured hook each run was: the hooks of its event whose matcher
 * matches; one is exact, with several the k-th run of a burst is the k-th configured.
 */
export function attribute(
  hooks: readonly ContextHook[],
  runs: readonly HookRun[],
): Map<HookRun, ContextHook | null> {
  const out = new Map<HookRun, ContextHook | null>();
  const burst = new Map<string, { at: number; count: number }>();
  const sorted = [...runs].sort((a, b) => a.startedAt - b.startedAt || (a.order ?? 0) - (b.order ?? 0));
  for (const run of sorted) {
    const value = runValue(run);
    const candidates = hooks.filter((h) => h.event === run.event && matches(h.matcher, value));
    if (candidates.length <= 1) {
      out.set(run, candidates[0] ?? null);
      continue;
    }
    const key = `${run.process}\n${run.name}`;
    const was = burst.get(key);
    const k = was && run.startedAt - was.at <= BURST_MS && was.count < candidates.length ? was.count : 0;
    burst.set(key, { at: k === 0 ? run.startedAt : (was as { at: number }).at, count: k + 1 });
    out.set(run, candidates[k] ?? null);
  }
  return out;
}

/**
 * A hook's row: worked and not run yet are usual; blocked, cancelled and off have their words (a
 * block is the hook doing its work, not a fault); a failed one its red dot.
 */
function hookLook(state: HookState, t: Translate): Pick<Row, 'mark' | 'status' | 'unseen'> {
  switch (state) {
    case 'success':
      return usual(t('ctx.hook.worked'));
    case 'never':
      return usual(t('ctx.hook.never'));
    case 'failed':
      return FAILED;
    case 'blocked':
      return word(t('ctx.word.blocked'));
    case 'cancelled':
      return word(t('ctx.word.cancelled'));
    case 'off':
      return word(t('ctx.word.off'));
  }
}

/** A hook's name: its script or program, else what it is. */
export function hookLabel(hook: Pick<ContextHook, 'label' | 'kind' | 'event'>, t: Translate): string {
  if (hook.label) return hook.label;
  if (hook.kind === 'prompt') return t('ctx.hook.prompt');
  if (hook.kind === 'agent') return t('ctx.hook.agent');
  if (hook.kind === 'mcpTool') return t('ctx.hook.serverTool');
  return hook.event;
}

/** A run's hook label for the log: the configured hook's, else its event's own word. */
export type HookNamer = (run: Pick<HookRun, 'id' | 'event' | 'name'>) => string;

export interface HookInput {
  files: ContextFiles | null;
  runs: readonly HookRun[];
}

/** The Hooks group: one row per configured handler, then runs of hooks not in the files. */
export function hookItems(input: HookInput, t: Translate): { items: HookItem[]; namer: HookNamer } {
  const hooks = input.files?.hooks ?? [];
  const off = input.files?.allHooksOff ?? null;
  const owner = attribute(hooks, input.runs);
  const last = new Map<string, HookRun>();
  const byRun = new Map<string, string>();
  for (const [run, hook] of owner) {
    const key = hook ? `hook:${hook.id}` : `hook:run:${run.name}`;
    byRun.set(run.id, hook ? hookLabel(hook, t) : runValue(run));
    const was = last.get(key);
    if (!was || was.startedAt <= run.startedAt) last.set(key, run);
  }
  const look = (state: HookState) => hookLook(state, t);
  const items: HookItem[] = hooks.map((hook) => {
    const run = last.get(`hook:${hook.id}`) ?? null;
    const state: HookState = off ? 'off' : (run?.outcome ?? 'never');
    return {
      key: `hook:${hook.id}`,
      name: hookLabel(hook, t),
      source: hook.event,
      hook,
      state,
      last: run,
      event: hook.event,
      ...look(state),
    };
  });
  for (const [key, run] of last) {
    if (!key.startsWith('hook:run:')) continue;
    const value = runValue(run);
    items.push({
      key,
      name: value ? `${run.event} ${value}` : run.event,
      source: null,
      hook: null,
      state: run.outcome,
      last: run,
      event: run.event,
      ...look(run.outcome),
    });
  }
  const namer: HookNamer = (run) => byRun.get(run.id) ?? runValue(run);
  return { items, namer };
}

/** A settings file that could not be read, as one line. */
export function problemText(problem: ContextFileProblem, t: Translate): string {
  const file = baseName(problem.file);
  switch (problem.code) {
    case 'invalid':
      return typeof problem.line === 'number'
        ? t('ctx.problem.invalidLine', { file, line: problem.line })
        : t('ctx.problem.invalid', { file });
    case 'tooLarge':
      return t('ctx.problem.tooLarge', { file });
    case 'link':
      return t('ctx.problem.link', { file });
    case 'unreadable':
      return t('ctx.problem.unreadable', { file });
  }
}

/** The key/value lines of a hook's detail; `why` is the live reason of its last run. */
export function hookDetail(item: HookItem, why: string | null, t: Translate): KeyValue[] {
  const run = item.last;
  const code = run?.exitCode ?? null;
  const state: KeyValue = (() => {
    switch (item.state) {
      case 'success':
        return { key: t('ctx.key.state'), value: t('ctx.hook.worked'), tone: 'ok' as Tone };
      case 'failed':
        return {
          key: t('ctx.key.state'),
          value: code === null ? t('ctx.hook.failed') : t('ctx.hook.failedCode', { code }),
          tone: 'error' as Tone,
        };
      case 'blocked':
        return {
          key: t('ctx.key.state'),
          value: code === null ? t('ctx.hook.blocked') : t('ctx.hook.blockedCode', { code }),
          tone: 'attention' as Tone,
        };
      case 'cancelled':
        return { key: t('ctx.key.state'), value: t('ctx.hook.cancelled') };
      case 'never':
        return { key: t('ctx.key.state'), value: t('ctx.hook.never'), tone: 'muted' as Tone };
      case 'off':
        return { key: t('ctx.key.state'), value: t('ctx.hook.off'), tone: 'muted' as Tone };
    }
  })();
  const out: KeyValue[] = [state];
  if (why) out.push({ key: t('ctx.key.why'), value: why, wrap: true });
  if (run)
    out.push({
      key: t('ctx.key.lastRun'),
      value:
        run.durationMs === null
          ? logClock(run.startedAt)
          : t('ctx.hook.lastRun', { time: logClock(run.startedAt), duration: hookTime(run.durationMs) }),
    });
  const hook = item.hook;
  if (!hook) return out;
  if (hook.matcher) out.push({ key: t('ctx.key.matches'), value: hook.matcher, mono: true });
  const label = hookLabel(hook, t);
  const command =
    hook.argCount === 0
      ? label
      : hook.argCount === 1
        ? t('ctx.hook.arg', { label })
        : t('ctx.hook.args', { label, count: hook.argCount });
  out.push({ key: t('ctx.key.command'), value: command, mono: hook.kind === 'command' });
  out.push({
    key: t('ctx.key.from'),
    value: t('ctx.hook.from', { scope: scopeWord(hook.scope, t), file: hook.file }),
  });
  return out;
}

// ---- Agents ----

export interface AgentItem extends Row {
  agent: string;
}

/** The Agents group: init's, the catalog's and the report's agents, by name. */
export function agentItems(
  init: LoadedInit | null,
  catalog: SessionCatalog | null,
  report: ContextReport | null,
  t: Translate,
): AgentItem[] {
  const sources = new Map<string, { source: string; plugin: string | null }>();
  for (const a of report?.agents ?? [])
    sources.set(a.agentType, { source: a.source, plugin: a.pluginId?.split('@')[0] ?? null });
  const names = new Set([
    ...(init?.agents ?? []),
    ...(catalog?.agents.map((a) => a.name) ?? []),
    ...sources.keys(),
  ]);
  return [...names]
    .sort((a, b) => a.localeCompare(b))
    .map((agent) => {
      const known = sources.get(agent);
      const { short, prefix } = splitName(agent);
      const source = known
        ? known.source === 'plugin'
          ? known.plugin
            ? t('ctx.source.plugin', { name: known.plugin })
            : sourceWord('plugin', t)
          : sourceWord(known.source, t)
        : prefix
          ? t('ctx.source.plugin', { name: prefix })
          : null;
      return { key: `agent:${agent}`, agent, name: short, source, mark: 'none', status: null, unseen: null };
    });
}

// ---- Plugins ----

export type PluginState = 'loaded' | 'failed' | 'offHere' | 'offNext' | 'onNext';

export interface PluginItem extends Row {
  /**
   * The id the chat's choices use (`name@marketplace`); null when nothing told it (a plugin that
   * only failed, named by its name): no choice can name it, so its detail offers none.
   */
  plugin: string | null;
  state: PluginState;
  from: string | null;
  why: string | null;
}

export interface PluginInput {
  init: LoadedInit | null;
  files: ContextFiles | null;
  choices: ExtensionChoices;
  launched: ExtensionChoices;
  running: boolean;
}

/** A plugin id as settings files key it (`name@origin`), as the core checks it (`is_plugin_id`). */
export function isPluginId(id: string): boolean {
  const at = id.indexOf('@');
  if (at < 0) return false;
  const [name, origin] = [id.slice(0, at), id.slice(at + 1)];
  const ok = (part: string) => part.length >= 1 && part.length <= 100 && /^[A-Za-z0-9._-]+$/u.test(part);
  return ok(name) && ok(origin) && origin !== 'inline';
}

/**
 * The Plugins group: loaded and failed plugins, and those this chat turned off; one row per
 * plugin, whether a load error names it by its id or only by its name.
 */
export function pluginItems(input: PluginInput, t: Translate): PluginItem[] {
  const info = new Map((input.files?.plugins ?? []).map((p) => [p.name, p]));
  const errors = new Map<string, string | null>();
  for (const e of input.init?.pluginErrors ?? []) if (!errors.has(e.plugin)) errors.set(e.plugin, e.message);
  /** The errors by the name part of what they name. */
  const byName = new Map([...errors.keys()].map((named) => [named.split('@')[0] as string, named]));
  const offHere = new Set(input.choices.pluginsOff);
  const wasOff = new Set(input.launched.pluginsOff);
  const out: PluginItem[] = [];
  /** The same plugin: the same id, or the same name where one of them has no id. */
  const same = (p: PluginItem, name: string, id: string | null) =>
    id !== null && p.plugin !== null ? p.plugin === id : p.name === name;
  const add = (name: string, id: string | null, marketplace: string | null, loaded: boolean) => {
    if (out.some((p) => same(p, name, id))) return;
    // By its id; else by its name, or, without an id of its own, any error of that name.
    const error =
      id !== null && errors.has(id)
        ? id
        : errors.has(name)
          ? name
          : id === null
            ? (byName.get(name) ?? null)
            : null;
    let state: PluginState;
    if (id !== null && offHere.has(id))
      state = input.running && loaded && !wasOff.has(id) ? 'offNext' : 'offHere';
    else if (id !== null && wasOff.has(id) && input.running) state = 'onNext';
    else state = error !== null ? 'failed' : 'loaded';
    const own = info.get(name);
    out.push({
      key: `plugin:${id ?? name}`,
      plugin: id,
      name,
      // Its version, as the row's source.
      source: own?.version ?? null,
      state,
      from: marketplace ?? own?.from ?? null,
      why: error === null ? null : (errors.get(error) ?? null),
      // Loaded is usual; a failed one's red mark says so; one off, now or from the next message,
      // has its word.
      ...(state === 'loaded'
        ? usual(t('ctx.plugin.loaded'))
        : state === 'failed'
          ? FAILED
          : word(t('ctx.word.off'))),
    });
  };
  for (const p of input.init?.plugins ?? []) {
    if (p.own) continue;
    add(p.name, p.id !== null && isPluginId(p.id) ? p.id : null, p.marketplace, true);
  }
  // A plugin that failed to load is known by what its error names: `name@marketplace` or the name.
  for (const named of errors.keys()) {
    const id = isPluginId(named) ? named : null;
    const at = named.indexOf('@');
    add(at < 0 ? named : named.slice(0, at), id, id === null ? null : named.slice(at + 1), false);
  }
  for (const id of [...offHere, ...wasOff]) {
    if (!isPluginId(id)) continue;
    const at = id.indexOf('@');
    add(id.slice(0, at), id, id.slice(at + 1), false);
  }
  return out;
}

/** The key/value lines of a plugin's detail; its version stands in its row. */
export function pluginDetail(item: PluginItem, t: Translate): KeyValue[] {
  const STATE: Record<PluginState, Parameters<Translate>[0]> = {
    loaded: 'ctx.plugin.loaded',
    failed: 'ctx.plugin.failed',
    offHere: 'ctx.server.offHere',
    offNext: 'ctx.server.offNext',
    onNext: 'ctx.server.onNext',
  };
  const out: KeyValue[] = [
    { key: t('ctx.key.state'), value: t(STATE[item.state]), tone: item.state === 'failed' ? 'error' : 'fg' },
  ];
  if (item.why) out.push({ key: t('ctx.key.why'), value: item.why, wrap: true });
  if (item.from) out.push({ key: t('ctx.key.from'), value: item.from });
  return out;
}

// ---- Marks ----

/**
 * A group's mark, while it is folded and holds a problem (an open one shows its rows): amber wins
 * over red.
 */
export function groupMark(rows: readonly Pick<Row, 'mark'>[], open: boolean): MarkState | undefined {
  if (open) return undefined;
  if (rows.some((r) => r.mark === 'needsYou')) return 'needsYou';
  return rows.some((r) => r.mark === 'failed') ? 'failed' : undefined;
}

/** What the session part of the Context panel keeps (stores/context.svelte.ts), as the mark reads it. */
interface MarkSession {
  running: boolean;
  init: { mcpServers: McpServer[] } | null;
  parts: {
    extensions: ServerInput['part'] & {
      choices: ExtensionChoices;
      launched: ExtensionChoices;
      loaded: LoadedInit | null;
    };
    context: { files: ContextFiles | null; hookRuns: readonly HookRun[] };
  };
}

/** The Session group's id: the chat's latest Claude Code session id (`claude --resume <id>`). */
export function cliSessionId(chat: SessionListItem): string | null {
  const id = chat.session.vendorSessions.at(-1)?.vendorSessionId ?? '';
  return /^[A-Za-z0-9-]{1,64}$/u.test(id) ? id : null;
}

/**
 * The Context button's mark: `needsYou` when a server needs a sign-in; else `failed` when a
 * server or a plugin failed, or a hook's last run failed. It follows the state, never the opening.
 */
export function contextMark(c: Pick<PanelContext, 'session'>): PanelMark {
  const session = c.session as unknown as MarkSession | null;
  if (!session) return null;
  const part = session.parts.extensions;
  const t: Translate = (key) => key;
  const servers = serverItems(
    {
      initServers: session.init?.mcpServers ?? [],
      part,
      choices: part.choices,
      launched: part.launched,
      running: session.running,
      files: session.parts.context.files,
    },
    t,
  );
  if (servers.some((s) => s.state === 'needsAuth')) return 'needsYou';
  if (servers.some((s) => s.state === 'failed')) return 'failed';
  const plugins = pluginItems(
    {
      init: part.loaded,
      files: null,
      choices: part.choices,
      launched: part.launched,
      running: session.running,
    },
    t,
  );
  if (plugins.some((p) => p.state === 'failed')) return 'failed';
  const { items } = hookItems(
    { files: session.parts.context.files, runs: session.parts.context.hookRuns },
    t,
  );
  return items.some((h) => h.state === 'failed') ? 'failed' : null;
}
