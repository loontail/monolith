// The dev mocks against what the real CLI sends. Every flag's world runs with fake timers (its
// stored histories, then every chat attached, sent a message, its choices changed, Stop halfway
// and a new chat started), and the events it emits are reduced to the shapes of
// fixtures/claude/<newest>/events/shapes.json (`crates/monolith-adapter-claude/tests/
// event_shapes.rs`, the same reduction: $lib/dev/shapes). A tool's input is not compared (the
// model's, per tool), nor the words of fields that name things (NAMES).
//
// Real data first: a kind or field the mocks send must be in that file, or in MOCK_ONLY with
// why no recording has it; a field the parsers ($lib/chat/events) read that the mocks never
// send, of a kind the mocks send, must be in REAL_ONLY. Which fields the parsers read is seen,
// not guessed: each payload goes to the parsers behind a Proxy that notes every read, on the
// mocks' payloads and on a payload built from each real kind's shape. The rhythm of the live
// counters follows the recordings', except where RHYTHM says why not. An entry that is no
// longer true fails, so the lists only shrink as recordings come in.
//
// `CONFORMANCE_PRINT=<file>` writes the differences, the mocks' shapes and the parsers' reads
// there as JSON.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { chatEvent, EVENT_PARSERS } from '$lib/chat/events';
import { kindName } from '$lib/chat/events/read';
import type { SessionEvent } from '$lib/runtime/types';
import { DEFAULT_OPTIONS } from '$lib/runtime/types';
import { fixtureJson } from '../fixtures';
import {
  addTo,
  emptyShape,
  enumWords,
  fromJson,
  key,
  parentPath,
  type Field,
  type Shape,
  type ShapeJson,
} from '../shapes';
import { FLAGS, MOCK_AREAS } from './areas';
import { MOCK_CLI_VERSION, MockWorld } from './world';

interface ShapesFile {
  version: string;
  recordings: string[];
  kinds: Record<string, ShapeJson>;
  rhythm: {
    responses: Record<string, number>;
    thinking: { estimatesPerBlock: Record<string, number>; estimatesThatWentDown: number };
  };
}

// ---------------------------------------------------------------------------------------------
// The mocks' events
// ---------------------------------------------------------------------------------------------

/** How long each world plays: the slowest reply streams for about a minute. */
const PLAY_MS = 90_000;

/**
 * Every event one world emits: its stored histories, what attaching replays, and what plays
 * live (`live`: from the first action on).
 */
async function worldEvents(flags: readonly string[]): Promise<{ all: SessionEvent[]; live: SessionEvent[] }> {
  vi.useFakeTimers({ now: new Date('2026-11-24T19:30:00Z') });
  const world = new MockWorld(new Set(flags), Object.values(MOCK_AREAS));
  const rt = world.runtime();
  const stored: SessionEvent[] = [];
  const live: SessionEvent[] = [];
  const take = (batch: SessionEvent[]) =>
    void live.push(...batch.filter((e) => kindName(e) !== 'replayDone'));
  // What is stored and not attached below (a chat without a row).
  const chats = new Set(world.chats.map((c) => c.id));
  for (const [id, s] of world.sessions) if (!chats.has(id)) stored.push(...s.events);
  for (const chat of [...world.chats]) {
    // The first batch is the replay of what is stored; the rest plays live.
    let replay = true;
    await rt.sessions.attachEvents(chat.id, 0, (batch) => {
      if (replay) stored.push(...batch);
      else take(batch);
      replay = false;
    });
  }
  // What the user does in a chat: a message, the composer's choices, a stop of its background work.
  const actions: Promise<unknown>[] = [...world.chats].flatMap((chat) => [
    rt.sessions.send(chat.id, { text: 'Look at the status line handler.', attachments: [] }),
    rt.sessions.setModel(chat.id, 'sonnet'),
    rt.sessions.setPermissionMode(chat.id, 'acceptEdits'),
    rt.sessions.applySettings(chat.id, { effort: 'high', ultracode: false }),
  ]);
  const project = world.projects[0];
  const profile = world.views[0]?.profile.id;
  const started =
    project && profile ? rt.sessions.start(project.id, profile, { ...DEFAULT_OPTIONS }, take) : null;
  await vi.advanceTimersByTimeAsync(PLAY_MS / 2);
  // Halfway: Stop on what still works, and on the background work.
  for (const [id, s] of world.sessions) {
    if (s.state === 'working') actions.push(rt.sessions.interrupt(id));
    for (const e of s.events) {
      const task = (e.payload as Record<string, unknown> | null)?.taskId;
      if (kindName(e) === 'taskStarted' && typeof task === 'string')
        actions.push(rt.sessions.stopTask(id, task));
    }
  }
  await vi.advanceTimersByTimeAsync(PLAY_MS / 2);
  await Promise.all([...actions, started]);
  for (const s of world.sessions.values()) s.stopPlaying();
  vi.useRealTimers();
  return { all: [...stored, ...live], live };
}

// ---------------------------------------------------------------------------------------------
// What the parsers read
// ---------------------------------------------------------------------------------------------

const join = (prefix: string, segment: string) => (prefix ? `${prefix}.${segment}` : segment);

/** The payload paths the parsers read of one event (`reads`), and those they hand on whole (`whole`). */
function parserReads(kind: string, payload: unknown): { reads: Set<string>; whole: Set<string> } {
  const reads = new Set<string>();
  const whole = new Set<string>();
  const paths = new WeakMap<object, string>();
  let on = true;
  const wrap = (v: unknown, path: string): unknown => {
    if (v === null || typeof v !== 'object') return v;
    const proxy = new Proxy(v, {
      get(target, prop, receiver) {
        const value: unknown = Reflect.get(target, prop, receiver);
        if (!on || typeof prop === 'symbol') return value;
        if (Array.isArray(target)) {
          if (!/^\d+$/u.test(prop)) return value;
          reads.add(`${path}[]`);
          return wrap(value, `${path}[]`);
        }
        const child = join(path, key(prop));
        reads.add(child);
        return wrap(value, child);
      },
    });
    paths.set(proxy, path);
    return proxy;
  };
  const event: SessionEvent = {
    seq: 1,
    ts: 0,
    sessionId: 's1',
    turnId: null,
    itemId: null,
    kind: { type: 'other', value: kind },
    payload: wrap(payload, '') as SessionEvent['payload'],
    source: 'stream',
    raw: null,
  };
  const parsed = chatEvent(event);
  on = false;
  // A part of the payload the parsed event keeps as it is: its readers are elsewhere.
  const seen = new Set<unknown>();
  const visit = (v: unknown) => {
    if (v === null || typeof v !== 'object' || seen.has(v)) return;
    seen.add(v);
    const path = paths.get(v);
    if (path !== undefined) return void whole.add(path);
    for (const child of Object.values(v)) visit(child);
  };
  visit(parsed);
  return { reads, whole };
}

/** A payload with every path of a real kind's shape, its richest type each. */
function skeleton(shape: Shape): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  const containers = new Map<string, unknown>([['', root]]);
  const sample = (f: Field): unknown =>
    f.types.has('object')
      ? {}
      : f.types.has('list')
        ? []
        : f.types.has('string')
          ? ([...(enumWords(f) ?? [])][0] ?? 'x')
          : f.types.has('number')
            ? 1
            : f.types.has('bool')
              ? true
              : null;
  const depth = (p: string) => p.split(/\.|\[\]/u).length;
  for (const [path, f] of [...shape.fields].sort((a, b) => depth(a[0]) - depth(b[0]))) {
    const parent = parentPath(path);
    const container = containers.get(parent);
    if (container === null || typeof container !== 'object') continue;
    const v = sample(f);
    if (path.endsWith('[]')) (container as unknown[]).push(v);
    else {
      const segment = path.slice(parent ? parent.length + 1 : 0);
      (container as Record<string, unknown>)[segment === '*' ? 'k' : segment] = v;
    }
    if (v !== null && typeof v === 'object') containers.set(path, v);
  }
  return root;
}

// ---------------------------------------------------------------------------------------------
// The lists
// ---------------------------------------------------------------------------------------------

/**
 * Why the mocks send what no recording has. `monolith`: Monolith makes it (the file that does,
 * which must name the kind); `noSample`: the CLI sends it, but no recording has it yet (the
 * capture scenario that gives one, crates/scrub-fixtures SCENARIOS); `mockOnly`: a state of the
 * mocks no CLI sends (what it shows).
 */
type Why = { monolith: string } | { noSample: string } | { mockOnly: string };

const ADAPTER = 'crates/monolith-adapter-claude/src';
const own = (file: string): Why => ({ monolith: `${ADAPTER}/${file}` });
const need = (scenario: string): Why => ({ noSample: scenario });

/**
 * The live thinking and token counts of the mocks (script.ts `thinking`, `thinkingLive`,
 * `output`) are being reworked with the thinking rhythm; they follow the recordings with that
 * change.
 */
const THINKING = 'the thinking and token rhythm of script.ts is being reworked (thinkingLive, output)';

/** Keys: `kind`, `kind path` (a field), `kind path:type`, `kind path=word`. */
const MOCK_ONLY: Readonly<Record<string, Why>> = {
  // Monolith's own kinds and fields.
  chatEvicted: own('structured/tasks.rs'),
  cliVersionChanged: own('structured/init.rs'),
  effortChanged: own('structured/control.rs'),
  modelChanged: own('structured/control.rs'),
  extensionChoicesChanged: own('structured/choices.rs'),
  interactionOpened: own('mapper.rs'),
  interactionAnswered: own('structured/interactions.rs'),
  interactionClosed: own('structured/interactions.rs'),
  messagesCancelled: own('structured/actions.rs'),
  processStarted: own('structured/lifecycle.rs'),
  processExited: own('structured/lifecycle.rs'),
  userPrompt: own('structured/lifecycle.rs'),
  statusChanged: own('structured/mod.rs'),
  warning: own('session.rs'),
  'permissionModeChanged applied': own('structured/control.rs'),
  'permissionModeChanged requested': own('structured/control.rs'),
  'mcpStatusChanged servers[].connectedAt': own('structured/extensions.rs'),
  'mcpStatusChanged servers[].startedInMs': own('structured/extensions.rs'),
  // The thinking rhythm's (THINKING).
  'agentThinking parentToolUseId': { mockOnly: THINKING },
  // Tool rows no recording has.
  'toolCallStarted kind=findings': need('e1-tool-rows'),
  'toolCallStarted kind=mcp': need('e1-tool-rows'),
  'toolCallStarted kind=message': need('e1-tool-rows'),
  'toolCallStarted kind=notify': need('e1-tool-rows'),
  'toolCallStarted kind=skill': need('e1-tool-rows'),
  'toolCallStarted kind=web': need('e1-tool-rows'),
  'toolCallStarted mcpServer': need('e1-tool-rows'),
  'toolCallFinished result.attachments': need('e1-tool-rows'),
  'toolCallFinished result.images': need('e1-tool-rows'),
  'toolCallFinished structured.count': need('e1-tool-rows'),
  'toolCallFinished structured.firstPage': need('e1-tool-rows'),
  'toolCallFinished structured.originalSize': need('e1-tool-rows'),
  'toolCallFinished structured.gitDiff': need('e1-tool-rows'),
  'toolCallFinished structured.gitOperation': need('e1-tool-rows'),
  'toolCallFinished structured.kind=mcp': need('e1-tool-rows'),
  'toolCallFinished structured.type=parts': need('e1-tool-rows'),
  'toolCallFinished structured.resourceLinks': need('e1-tool-rows'),
  // MCP servers of every source, transport and state.
  'mcpStatusChanged servers[].endpoint.argCount': need('e2-mcp-servers'),
  'mcpStatusChanged servers[].endpoint.args': need('e2-mcp-servers'),
  'mcpStatusChanged servers[].endpoint.program': need('e2-mcp-servers'),
  'mcpStatusChanged servers[].endpoint.script': need('e2-mcp-servers'),
  'mcpStatusChanged servers[].envNames[]': need('e2-mcp-servers'),
  'mcpStatusChanged servers[].headerNames[]': need('e2-mcp-servers'),
  'mcpStatusChanged servers[].error': need('e2-mcp-servers'),
  'mcpStatusChanged servers[].failure': need('e2-mcp-servers'),
  'mcpStatusChanged servers[].tools[]': need('e2-mcp-servers'),
  'mcpStatusChanged servers[].scope=project': need('e2-mcp-servers'),
  'mcpStatusChanged servers[].scope=user': need('e2-mcp-servers'),
  'mcpStatusChanged servers[].source=plugin': need('e2-mcp-servers'),
  'mcpStatusChanged servers[].source=project': need('e2-mcp-servers'),
  'mcpStatusChanged servers[].source=user': need('e2-mcp-servers'),
  'mcpStatusChanged servers[].status=connected': need('e2-mcp-servers'),
  'mcpStatusChanged servers[].status=failed': need('e2-mcp-servers'),
  'mcpStatusChanged servers[].transport=http': need('e2-mcp-servers'),
  'mcpStatusChanged servers[].transport=stdio': need('e2-mcp-servers'),
  'vendorSessionStarted mcpServers[].source=local': need('e2-mcp-servers'),
  'vendorSessionStarted mcpServers[].source=managed': need('e2-mcp-servers'),
  'vendorSessionStarted mcpServers[].source=plugin': need('e2-mcp-servers'),
  'vendorSessionStarted mcpServers[].source=project': need('e2-mcp-servers'),
  'vendorSessionStarted mcpServers[].source=user': need('e2-mcp-servers'),
  'vendorSessionStarted mcpServers[].status=disabled': need('e2-mcp-servers'),
  'vendorSessionStarted mcpServers[].status=failed': need('e2-mcp-servers'),
  // The context window's report and the typed /context and /usage.
  'agentText contextReport': need('e3-context-report'),
  'agentText usageReport': need('e3-context-report'),
  'contextUsageReported agents[]': need('e3-context-report'),
  'contextUsageReported categories[].id=custom_agents': need('e3-context-report'),
  'contextUsageReported categories[].id=mcp_tools': need('e3-context-report'),
  'contextUsageReported memoryFiles[].type=User': need('e3-context-report'),
  'contextUsageReported skills.items[].path': need('e3-context-report'),
  'contextUsageReported skills.items[].pluginId': need('e3-context-report'),
  'contextUsageReported skills.items[].pluginName': need('e3-context-report'),
  'contextUsageReported skills.items[].source=plugin': need('e3-context-report'),
  'contextUsageReported skills.items[].source=projectSettings': need('e3-context-report'),
  'contextUsageReported skills.items[].source=userSettings': need('e3-context-report'),
  // Plugins and the / commands of every origin.
  'commandsChanged commands[].origin=account': need('e4-plugins-and-commands'),
  'commandsChanged commands[].origin=custom': need('e4-plugins-and-commands'),
  'commandsChanged commands[].origin=mcpPrompt': need('e4-plugins-and-commands'),
  'commandsChanged commands[].origin=plugin': need('e4-plugins-and-commands'),
  'vendorSessionStarted loadedPlugins[]': need('e4-plugins-and-commands'),
  'vendorSessionStarted pluginErrors[]': need('e4-plugins-and-commands'),
  // The user's hooks.
  hookRun: need('e5-hooks'),
  // What the CLI says besides the conversation.
  elicitationCompleted: need('e6-cli-notices'),
  modelRefusal: need('e6-cli-notices'),
  notification: need('e6-cli-notices'),
  permissionDenied: need('e6-cli-notices'),
  // The plan's limits.
  'rateLimitUpdated rateLimitType=five_hour': need('e7-plan-limit'),
  'rateLimitUpdated status=allowed_warning': need('e7-plan-limit'),
  'rateLimitUpdated status=rejected': need('e7-plan-limit'),
  'turnFailed limit:object': need('e7-plan-limit'),
  'turnFailed limit.resetsAt': need('e7-plan-limit'),
  'turnFailed limit.window': need('e7-plan-limit'),
  // A workflow and the agents and tasks it runs.
  subagentStopped: need('e8-workflow'),
  taskProgress: need('e8-workflow'),
  'toolCallStarted parentToolUseId': need('e8-workflow'),
  'backgroundTasksChanged tasks[].kind=workflow': need('e8-workflow'),
  'backgroundTasksChanged tasks[].parentTaskId:string': need('e8-workflow'),
  'backgroundTasksChanged tasks[].taskType=local_workflow': need('e8-workflow'),
  'taskStarted kind=workflow': need('e8-workflow'),
  'taskStarted parentTaskId:string': need('e8-workflow'),
  'taskStarted taskType=local_workflow': need('e8-workflow'),
  'taskStarted workflowName:string': need('e8-workflow'),
  'taskEnded toolUseId:null': need('e8-workflow'),
  'toolCallFinished structured.kind=workflow': need('e8-workflow'),
  'toolCallFinished structured.runId': need('e8-workflow'),
  'toolCallFinished structured.summary': need('e8-workflow'),
  'toolCallFinished structured.taskType': need('e8-workflow'),
  'toolCallFinished structured.workflowName': need('e8-workflow'),
  'scheduleChanged jobs[].expiresAt:null': need('e8-workflow'),
  // The composer's choices.
  'permissionModeChanged permissionMode=acceptEdits': need('e9-choices'),
  'settingsReported effort=high': need('e9-choices'),
  'settingsReported sources[]=project': need('e9-choices'),
  // Stop while the answer streams.
  'agentText interrupted': need('e10-stop-while-streaming'),
  'turnFailed terminalReason=aborted_streaming': need('e10-stop-while-streaming'),
};

/** Keys: `kind` (a parsed kind the mocks never send) or `kind path` (a read field they omit). */
const REAL_ONLY: Readonly<Record<string, string>> = {
  agentThinkingDelta: THINKING,
  'agentThinking durationMs': THINKING,
  'agentThinking startedAt': THINKING,
  'hookRun order': 'the mocks run one hook per event',
  'hookRun skipped': 'no mock hook is skipped',
  'hookRun startedAt': 'the mocks record hook runs once they ended',
  'interactionAnswered record':
    'the mocks answer cards without the record a replay shows (structured/interactions.rs)',
  'mcpStatusChanged servers[].hasHeadersHelper': 'no mock server has a headers helper',
  'messagesCancelled reason': 'the mocks cancel queued messages by Stop only (no Take back, no Send now)',
  'permissionDenied hiddenCharacters': 'no mock denial has hidden characters',
  'processExited appExit': 'only a process Monolith itself left running when it ended has it',
  'processExited refused': 'only a process Monolith stopped for its sign-in or settings has it',
  'taskEnded report': 'no mock agent ends with a report of its own',
  'taskProgress workflow.phases[].listed[].error': 'no mock workflow agent fails',
  'taskStarted prompt': 'the mocks start tasks without the agent’s prompt',
  'toolCallFinished structured.agentId':
    'the mocks’ Agent calls end without the agent’s projection (results.rs agent)',
  'toolCallFinished structured.resolvedModel':
    'the mocks’ Agent calls end without the agent’s projection (results.rs agent)',
  'toolCallFinished structured.backgroundTaskId': 'no mock Bash call goes to the background by itself',
  'toolCallFinished structured.clampedDelaySeconds':
    'the mocks’ ScheduleWakeup ends without its projection (results.rs wakeup)',
  'toolCallFinished structured.scheduledFor':
    'the mocks’ ScheduleWakeup ends without its projection (results.rs wakeup)',
  'toolCallFinished structured.wasClamped':
    'the mocks’ ScheduleWakeup ends without its projection (results.rs wakeup)',
  'toolCallFinished structured.description':
    'the mocks’ CronCreate ends without its projection (results.rs cron)',
  'toolCallFinished structured.durable':
    'the mocks’ CronCreate ends without its projection (results.rs cron)',
  'toolCallFinished structured.humanSchedule':
    'the mocks’ CronCreate ends without its projection (results.rs cron)',
  'toolCallFinished structured.id': 'the mocks’ CronCreate ends without its projection (results.rs cron)',
  'toolCallFinished structured.nextFireAt':
    'the mocks’ CronCreate ends without its projection (results.rs cron)',
  'toolCallFinished structured.recurring':
    'the mocks’ CronCreate ends without its projection (results.rs cron)',
  'turnCompleted origin.runId': 'no mock turn is started by a task’s end',
  'turnFailed modelUsage': 'the mocks’ interrupted turns carry no running totals',
  'turnFailed startupFailureReason': 'no mock start is refused by the CLI itself',
  'userPrompt priority': 'only Send now’s prompt has it (structured/actions.rs); the mocks send none',
  'warning folded': 'no mock warning is a row of the log only',
  'warning itemId': 'no mock warning names its item',
};

/** Rhythm facts of the recordings the mocks do not follow, and why. */
const RHYTHM: Readonly<Record<string, string>> = {
  'responses outputProgress=1 usageUpdated=0': THINKING,
  'thinking more estimates than 23': THINKING,
};

// ---------------------------------------------------------------------------------------------
// The comparison
// ---------------------------------------------------------------------------------------------

/** A real enum is one seen this often. */
const MIN_ENUM = 3;

/**
 * Fields whose words are names of the user's setup or the model's own words (tools, agents,
 * skills, commands, a tool's input), not an enum: a word only the mocks use there is no
 * difference.
 */
const NAMES = new Set([
  'name',
  'tool',
  'subagentType',
  'agentType',
  'aliases',
  'terminalSlashCommands',
  'agents',
  'skills',
  'plugins',
  'tools',
  'slashCommands',
]);
const isNames = (path: string) =>
  path.startsWith('input.') || NAMES.has(path.replace(/\[\]/gu, '').split('.').at(-1) ?? '');

/**
 * Read for every event (`chatEvent`: the subagent a block belongs to); of Monolith's own kinds
 * it is no field the runtime sends.
 */
const SHARED_READS = new Set(['parentToolUseId']);

let real: ShapesFile;
const realShapes = new Map<string, Shape>();
const mock = new Map<string, Shape>();
const reads = new Map<string, Set<string>>();
const whole = new Map<string, Set<string>>();
/** Each world's events, and those it played live (ids repeat between worlds). */
const worlds: { all: SessionEvent[]; live: SessionEvent[] }[] = [];

/**
 * The rhythm facts of the mocks' live counters, as event_shapes.rs words them: per API response
 * (`responses <outputProgress=n usageUpdated=m>`), and per thinking block its estimates
 * (`thinking more estimates than <max>`, `thinking an estimate went down`).
 */
function rhythmOf(all: SessionEvent[][], maxEstimates: number): Set<string> {
  const out = new Set<string>();
  for (const events of all) {
    const responses = new Map<string, [number, number]>();
    // Each chat's open thinking block.
    const blocks = new Map<string, { key: string; estimates: number[] }>();
    const close = (chat: string) => {
      const block = blocks.get(chat);
      if (!block) return;
      if (block.estimates.length > maxEstimates) out.add(`thinking more estimates than ${maxEstimates}`);
      if (block.estimates.some((n, i) => i > 0 && n < (block.estimates[i - 1] ?? 0)))
        out.add('thinking an estimate went down');
      blocks.delete(chat);
    };
    for (const e of events) {
      const kind = kindName(e);
      const p = (e.payload ?? {}) as Record<string, unknown>;
      if (kind === 'outputProgress' || kind === 'usageUpdated') {
        if (p.parentToolUseId) continue;
        const id = `${e.sessionId} ${String(p.messageId)}`;
        const n = responses.get(id) ?? [0, 0];
        n[kind === 'outputProgress' ? 0 : 1]++;
        responses.set(id, n);
      } else if (kind === 'agentThinkingProgress') {
        const key = `${String(p.messageId)}:${String(p.blockIndex)}`;
        const block = blocks.get(e.sessionId);
        if (p.started === true) {
          close(e.sessionId);
          blocks.set(e.sessionId, { key, estimates: [] });
        } else if (block?.key === key && typeof p.estimatedTokens === 'number')
          block.estimates.push(p.estimatedTokens);
      } else if (kind === 'agentThinking') close(e.sessionId);
    }
    for (const chat of [...blocks.keys()]) close(chat);
    for (const [progress, usage] of responses.values())
      out.add(`responses outputProgress=${progress} usageUpdated=${usage}`);
  }
  return out;
}

function noteReads(kind: string, payload: unknown): void {
  if (!EVENT_PARSERS.has(kind)) return;
  const r = parserReads(kind, payload);
  const into = reads.get(kind) ?? new Set();
  for (const p of r.reads) into.add(p);
  reads.set(kind, into);
  const w = whole.get(kind) ?? new Set();
  for (const p of r.whole) w.add(p);
  whole.set(kind, w);
}

/** Whether the parsers read `path` of `kind`, or hand on a part that holds it. */
function isRead(kind: string, path: string): boolean {
  if (reads.get(kind)?.has(path)) return true;
  for (const w of whole.get(kind) ?? [])
    if (w === '' || path === w || path.startsWith(`${w}.`) || path.startsWith(`${w}[]`)) return true;
  return false;
}

/**
 * A tool's input is the model's, per tool (its fields are the tool's schema, not the
 * transport's): it is not compared.
 */
const compared = (path: string) => !path.startsWith('input.');

/** Every difference, as the key a list entry would have. */
function differences(): { mockOnly: string[]; realOnly: string[] } {
  const mockOnly: string[] = [];
  const realOnly: string[] = [];
  for (const [kind, m] of mock) {
    const r = realShapes.get(kind);
    if (!r) {
      mockOnly.push(kind);
      // A kind of Monolith's own: its readers' fields the mocks never send.
      for (const path of reads.get(kind) ?? [])
        if (
          !m.fields.has(path) &&
          !SHARED_READS.has(path) &&
          (parentPath(path) === '' || m.fields.has(parentPath(path)))
        )
          realOnly.push(`${kind} ${path}`);
      continue;
    }
    for (const [path, f] of m.fields) {
      if (!compared(path)) continue;
      const rf = r.fields.get(path);
      if (!rf) {
        if (!m.fields.has(parentPath(path)) || r.fields.has(parentPath(path)) || parentPath(path) === '')
          mockOnly.push(`${kind} ${path}`);
        continue;
      }
      for (const t of f.types) if (!rf.types.has(t)) mockOnly.push(`${kind} ${path}:${t}`);
      const words = enumWords(rf);
      if (words && rf.count >= MIN_ENUM && f.words && !isNames(path))
        for (const w of f.words) if (!words.has(w)) mockOnly.push(`${kind} ${path}=${w}`);
    }
    for (const path of r.fields.keys())
      if (
        compared(path) &&
        !m.fields.has(path) &&
        isRead(kind, path) &&
        (parentPath(path) === '' || m.fields.has(parentPath(path)))
      )
        realOnly.push(`${kind} ${path}`);
  }
  for (const kind of realShapes.keys()) if (!mock.has(kind) && EVENT_PARSERS.has(kind)) realOnly.push(kind);
  return { mockOnly: mockOnly.sort(), realOnly: realOnly.sort() };
}

/** The mocks' rhythm facts the recordings do not have. */
function rhythmGaps(): Set<string> {
  const steps = Object.keys(real.rhythm.thinking.estimatesPerBlock).map(Number);
  const realFacts = new Set(Object.keys(real.rhythm.responses).map((k) => `responses ${k}`));
  if (real.rhythm.thinking.estimatesThatWentDown > 0) realFacts.add('thinking an estimate went down');
  // A stored history has no live counters: only what played live is the rhythm.
  const live = worlds.map((w) => w.live);
  return new Set([...rhythmOf(live, Math.max(0, ...steps))].filter((f) => !realFacts.has(f)));
}

describe('the dev mocks send what the real CLI sends', () => {
  beforeAll(async () => {
    real = fixtureJson<ShapesFile>('events/shapes.json');
    for (const [kind, j] of Object.entries(real.kinds)) {
      const shape = fromJson(j);
      realShapes.set(kind, shape);
      noteReads(kind, skeleton(shape));
    }
    for (const flag of FLAGS) worlds.push(await worldEvents([flag]));
    for (const e of worlds.flatMap((w) => w.all)) {
      const kind = kindName(e);
      const shape = mock.get(kind) ?? emptyShape();
      addTo(shape, e.payload);
      mock.set(kind, shape);
      noteReads(kind, e.payload);
    }
    const print = process.env.CONFORMANCE_PRINT;
    if (print) {
      const shapes = Object.fromEntries(
        [...mock].map(([k, s]) => [
          k,
          Object.fromEntries(
            [...s.fields].map(([p, f]) => [p, [...f.types, ...(f.words ?? ['(text)'])].join(' ')]),
          ),
        ]),
      );
      const parsed = Object.fromEntries([...reads].map(([k, r]) => [k, [...r].sort()]));
      const wholeParts = Object.fromEntries([...whole].map(([k, w]) => [k, [...w]]));
      const rhythm = [...rhythmGaps()];
      writeFileSync(
        print,
        JSON.stringify({ ...differences(), rhythm, shapes, reads: parsed, whole: wholeParts }, null, 1),
      );
    }
  }, 600_000);

  afterEach(() => vi.useRealTimers());

  it('lists every kind and field only the mocks send, and nothing else', () => {
    const { mockOnly } = differences();
    expect(mockOnly.filter((k) => !(k in MOCK_ONLY))).toEqual([]);
    expect(Object.keys(MOCK_ONLY).filter((k) => !mockOnly.includes(k))).toEqual([]);
  });

  it('lists every field the parsers read that the mocks omit, and nothing else', () => {
    const { realOnly } = differences();
    expect(realOnly.filter((k) => !(k in REAL_ONLY))).toEqual([]);
    expect(Object.keys(REAL_ONLY).filter((k) => !realOnly.includes(k))).toEqual([]);
  });

  it('keeps the rhythm of the recordings, except where RHYTHM says why not', () => {
    const gaps = rhythmGaps();
    expect([...gaps].filter((g) => !(g in RHYTHM))).toEqual([]);
    expect(Object.keys(RHYTHM).filter((g) => !gaps.has(g))).toEqual([]);
  });

  it('runs the CLI version of the newest recordings', () => {
    expect(MOCK_CLI_VERSION).toBe(real.version);
  });

  it('names a capture scenario for what has no real sample yet', () => {
    // The table of crates/scrub-fixtures/src/scenarios.rs, written for the UI's tests.
    const file = fileURLToPath(new URL('../../../../../../fixtures/claude/scenarios.json', import.meta.url));
    const names = new Set((JSON.parse(readFileSync(file, 'utf8')) as { name: string }[]).map((s) => s.name));
    const unknown = Object.entries(MOCK_ONLY).flatMap(([k, why]) =>
      'noSample' in why && !names.has(why.noSample) ? [`${k}: no scenario ${why.noSample}`] : [],
    );
    expect(unknown).toEqual([]);
  });

  it('names the file that makes each kind or field of Monolith own', () => {
    const repo = fileURLToPath(new URL('../../../../../../', import.meta.url));
    const wrong = Object.entries(MOCK_ONLY).flatMap(([k, why]) => {
      if (!('monolith' in why)) return [];
      const [kind = '', path = ''] = k.split(/[ :=]/u);
      const file = `${repo}${why.monolith}`;
      if (!existsSync(file)) return [`${k}: no ${why.monolith}`];
      const text = readFileSync(file, 'utf8');
      // The kind's wire name or its variant, and the field's own name.
      const named = (word: string) => text.includes(`"${word}"`) || text.includes(`'${word}'`);
      const variant = `EventKind::${kind.charAt(0).toUpperCase()}${kind.slice(1)}`;
      const field = path.replace(/\[\]/gu, '').split('.').at(-1) ?? '';
      const ok =
        (named(kind) || text.includes(variant)) && (!field || named(field) || text.includes(`${field}:`));
      return ok ? [] : [`${k}: ${why.monolith} does not name it`];
    });
    expect(wrong).toEqual([]);
  });
});
