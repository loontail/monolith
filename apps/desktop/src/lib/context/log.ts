// The Context panel's Log: one line per thing that happened to what the chat
// loaded, read from the chat's events. Replayed and live events go through the same projector, so a
// reopened chat shows the log it showed live. Pure, capped, and it never keeps what a tool, a hook
// or a server printed, nor any value of a variable, a header or an argument.

import type { ChatEvent } from '$lib/chat/events';
import { EFFORT_LABEL, modeName } from '$lib/chat/composer';
import { modelName } from '$lib/chat/models';
import { inConversation } from '$lib/chat/timeline.svelte';
import type { Tone } from '@monolith/design-system';
import { isEffort } from '$lib/chat/models';
import { baseName, hookTime, seconds, share, type Translate } from './format';
import type { HookNamer, HookRun } from './model';

export type LogKind =
  'session' | 'file' | 'mcp' | 'skill' | 'hook' | 'plugin' | 'context' | 'turn' | 'rule' | 'api' | 'notice';

export interface LogItem {
  key: string;
  ts: number;
  kind: LogKind;
  tone: Tone;
  /** The run a hook line is about: its label comes from the files when they are read. */
  hook?: Pick<HookRun, 'id' | 'event' | 'name'>;
  text: (t: Translate, hook: HookNamer) => string;
}

/** At most this many lines are kept; then the first line says older ones are not. */
export const LOG_CAP = 2000;
/** Calls whose start waits for their end. */
const OPEN_CAP = 500;

/** A line the Problems filter keeps. */
export const isProblem = (item: Pick<LogItem, 'tone'>): boolean =>
  item.tone === 'attention' || item.tone === 'error';

/** A line as Copy writes it: `19:40:04 mcp design-bridge failed, port 4110 is in use`. */
export function asLine(time: string, kind: string, text: string): string {
  return `${time} ${kind} ${text}`;
}

/** The first meaningful line of a text, cut. */
function firstLine(text: string | null | undefined, max = 300): string {
  const line = (text ?? '').split(/\r?\n/u).find((l) => l.trim() !== '') ?? '';
  const trimmed = line.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed;
}

/** A server's own name: a plugin's server without `plugin:<p>:`. */
const serverName = (name: string): string => /^plugin:[^:]+:(.+)$/u.exec(name)?.[1] ?? name;

/** `mcp__server__tool` as its server and tool. */
function mcpCall(name: string, server: string | null): { server: string; tool: string } | null {
  if (!name.startsWith('mcp__')) return null;
  const rest = name.slice(5);
  const at = rest.lastIndexOf('__');
  if (at < 0) return server ? { server: serverName(server), tool: rest } : null;
  return { server: serverName(server ?? rest.slice(0, at)), tool: rest.slice(at + 2) };
}

type Open = { at: number } & (
  { kind: 'mcp'; server: string; tool: string } | { kind: 'skill'; name: string }
);

export class LogProjector {
  /** The lines, oldest first. */
  readonly items: LogItem[] = [];
  /** Older lines were dropped. */
  dropped = false;
  #n = 0;
  /** Files read and server states, per process. */
  #read = new Set<string>();
  #servers = new Map<string, string>();
  #plugins = new Set<string>();
  #open = new Map<string, Open>();
  #percent: number | null = null;

  /** Reads one event; returns whether a line was added. */
  push(e: ChatEvent): boolean {
    const before = this.#n;
    this.#read_(e);
    return this.#n !== before;
  }

  #add(e: { ts: number }, kind: LogKind, tone: Tone, text: LogItem['text'], hook?: LogItem['hook']): void {
    this.#n += 1;
    this.items.push({ key: `l${this.#n}`, ts: e.ts, kind, tone, text, ...(hook ? { hook } : {}) });
    if (this.items.length > LOG_CAP) {
      this.items.splice(0, this.items.length - LOG_CAP);
      this.dropped = true;
    }
  }

  #read_(e: ChatEvent): void {
    const program = (t: Translate) => t('ctx.program');
    switch (e.type) {
      case 'processStarted': {
        this.#read.clear();
        this.#servers.clear();
        this.#plugins.clear();
        this.#open.clear();
        const version = e.cliVersion;
        this.#add(e, 'session', 'fg', (t) =>
          version
            ? t(e.resumed ? 'ctx.log.resumed' : 'ctx.log.started', { program: program(t), version })
            : t(e.resumed ? 'ctx.log.resumedPlain' : 'ctx.log.startedPlain', { program: program(t) }),
        );
        break;
      }
      case 'processExited':
        if (e.stopRequested) this.#add(e, 'session', 'fg', (t) => t('ctx.log.stopped'));
        else if (e.idleExit) this.#add(e, 'session', 'fg', (t) => t('ctx.log.idle'));
        else if (e.exitCode !== null && e.exitCode !== 0) {
          const code = e.exitCode;
          this.#add(e, 'session', 'error', (t) => t('ctx.log.exit', { code }));
        } else this.#add(e, 'session', 'fg', (t) => t('ctx.log.ended'));
        break;
      case 'modelChanged': {
        const model = e.model;
        if (e.applied !== null && model)
          this.#add(e, 'session', 'fg', (t) => t('ctx.log.model', { model: modelName(model) ?? model }));
        break;
      }
      case 'modeChanged': {
        const mode = e.permissionMode;
        if (e.requested && mode)
          this.#add(e, 'session', 'fg', (t) => t('ctx.log.mode', { mode: modeName(mode, t) }));
        break;
      }
      case 'effortChanged': {
        const effort = e.ultracode ? 'ultracode' : e.effort;
        if (effort)
          this.#add(e, 'session', 'fg', (t) =>
            t('ctx.log.effort', { effort: isEffort(effort) ? t(EFFORT_LABEL[effort]) : effort }),
          );
        break;
      }
      case 'extensionChoices': {
        const name = e.name;
        if (name) {
          const shown = e.kind === 'server' ? serverName(name) : (name.split('@')[0] as string);
          this.#add(e, 'session', 'fg', (t) =>
            t(e.off ? 'ctx.log.offHere' : 'ctx.log.onHere', { name: shown }),
          );
        }
        break;
      }
      case 'contextReport':
        for (const f of e.report.memoryFiles) {
          if (this.#read.has(f.path)) continue;
          this.#read.add(f.path);
          const file = baseName(f.path);
          const tokens = share(f.tokens);
          this.#add(e, 'file', 'fg', (t) => t('ctx.log.read', { file, tokens }));
        }
        break;
      case 'mcpStatus':
        for (const s of e.servers) {
          const was = this.#servers.get(s.name);
          this.#servers.set(s.name, s.status);
          if (was === s.status) continue;
          const name = serverName(s.name);
          if (s.status === 'connected') {
            const count = s.tools.length;
            const ms = s.startedInMs;
            this.#add(e, 'mcp', 'fg', (t) => {
              if (ms === null)
                return count === 1
                  ? t('ctx.log.connectedOnePlain', { name })
                  : t('ctx.log.connectedPlain', { name, count });
              const duration = seconds(ms);
              return count === 1
                ? t('ctx.log.connectedOne', { name, duration })
                : t('ctx.log.connected', { name, count, duration });
            });
          } else if (s.status === 'needs-auth') {
            this.#add(e, 'mcp', 'attention', (t) => t('ctx.log.needsAuth', { name }));
          } else if (s.status === 'failed') {
            const why = firstLine(s.failure?.reason ?? null);
            this.#add(e, 'mcp', 'error', (t) =>
              why ? t('ctx.log.failed', { name, why }) : t('ctx.log.failedPlain', { name }),
            );
          } else if (s.status === 'disabled' && was !== undefined) {
            this.#add(e, 'mcp', 'fg', (t) => t('ctx.log.turnedOff', { name }));
          }
        }
        break;
      case 'toolStarted': {
        const call = e.kind === 'mcp' || e.name.startsWith('mcp__') ? mcpCall(e.name, e.mcpServer) : null;
        const skill = e.name === 'Skill' ? (e.input as { skill?: unknown } | null)?.skill : undefined;
        if (call) this.#remember(e.toolUseId, { kind: 'mcp', at: e.ts, ...call });
        else if (typeof skill === 'string')
          this.#remember(e.toolUseId, { kind: 'skill', at: e.ts, name: skill });
        break;
      }
      case 'toolFinished': {
        const open = this.#open.get(e.toolUseId);
        if (!open) break;
        this.#open.delete(e.toolUseId);
        if (open.kind === 'skill') {
          const name = open.name.includes(':') ? open.name.slice(open.name.indexOf(':') + 1) : open.name;
          this.#add(e, 'skill', 'fg', (t) => t('ctx.log.skill', { name }));
        } else {
          const duration = seconds(e.durationMs ?? Math.max(0, e.ts - open.at));
          this.#add(e, 'mcp', 'fg', (t) =>
            t('ctx.log.call', { name: open.server, tool: open.tool, duration }),
          );
        }
        break;
      }
      case 'toolFailed': {
        const open = this.#open.get(e.toolUseId);
        if (!open) break;
        this.#open.delete(e.toolUseId);
        if (open.kind === 'mcp') {
          const duration = seconds(Math.max(0, e.ts - open.at));
          this.#add(e, 'mcp', 'error', (t) =>
            t('ctx.log.callFailed', { name: open.server, tool: open.tool, duration }),
          );
        }
        break;
      }
      case 'hookRun': {
        const run = { id: e.hookId, event: e.event, name: e.name };
        const code = e.exitCode ?? 0;
        const ms = e.durationMs;
        const tone: Tone =
          e.outcome === 'failed'
            ? 'error'
            : e.outcome === 'blocked'
              ? 'attention'
              : e.outcome === 'cancelled'
                ? 'muted'
                : 'fg';
        this.#add(
          e,
          'hook',
          tone,
          (t, hook) => {
            const label = hook(run);
            const event = e.event;
            if (e.outcome === 'blocked') return t('ctx.log.hookBlocked', { event, label, code });
            if (e.outcome === 'cancelled') return t('ctx.log.hookCancelled', { event, label });
            return ms === null
              ? t('ctx.log.hookPlain', { event, label, code })
              : t('ctx.log.hook', { event, label, code, duration: hookTime(ms) });
          },
          run,
        );
        break;
      }
      case 'hooksSkipped': {
        const count = e.skipped;
        this.#add(e, 'hook', 'muted', (t) => t('ctx.log.hooksSkipped', { count }));
        break;
      }
      case 'init':
        if (e.reset) break;
        for (const p of e.loaded.pluginErrors) {
          if (this.#plugins.has(p.plugin)) continue;
          this.#plugins.add(p.plugin);
          const name = p.plugin.split('@')[0] as string;
          const why = firstLine(p.message);
          this.#add(e, 'plugin', 'error', (t) =>
            why ? t('ctx.log.plugin', { name, why }) : t('ctx.log.pluginPlain', { name }),
          );
        }
        break;
      case 'turnCompleted': {
        const used = e.contextTokens;
        const window = e.contextWindow;
        if (used === null || !window) break;
        const percent = Math.round((used / window) * 100);
        if (this.#percent !== null && Math.abs(percent - this.#percent) < 1) break;
        this.#percent = percent;
        const words = { used: share(used), window: share(window), percent };
        this.#add(e, 'context', percent >= 90 ? 'attention' : 'fg', (t) => t('ctx.log.context', words));
        break;
      }
      case 'compaction': {
        if (e.phase !== 'finished') break;
        if (e.failed) {
          const why = firstLine(e.error);
          this.#add(e, 'context', 'error', (t) =>
            why ? t('ctx.log.compactFailed', { why }) : t('ctx.log.compactFailedPlain'),
          );
        } else {
          const tokens = e.preTokens;
          this.#add(e, 'context', 'fg', (t) =>
            tokens ? t('ctx.log.compacted', { tokens: share(tokens) }) : t('ctx.log.compactedPlain'),
          );
        }
        break;
      }
      case 'turnFailed': {
        if (e.interrupted || /interrupt/iu.test(e.subtype)) {
          this.#add(e, 'turn', 'muted', (t) => t('ctx.log.turnStopped'));
          break;
        }
        const why = firstLine(e.startReason ?? e.message) || e.subtype;
        this.#add(e, 'turn', 'error', (t) => t('ctx.log.turnFailed', { why }));
        break;
      }
      case 'refusal': {
        const model = e.fallbackModel;
        if (e.fallback && model)
          this.#add(e, 'turn', 'attention', (t) =>
            t('ctx.log.fallback', { model: modelName(model) ?? model }),
          );
        break;
      }
      case 'denied': {
        const tool = e.toolName;
        const by = e.denial.by;
        this.#add(e, 'rule', 'attention', (t) => t(`ctx.log.denied.${by}`, { tool }));
        break;
      }
      case 'apiRetry': {
        const attempt = e.attempt ?? 1;
        const max = e.maxRetries;
        const wait = e.retryDelayMs;
        this.#add(e, 'api', 'attention', (t) =>
          max !== null && wait !== null
            ? t('ctx.log.retry', { attempt, max, duration: seconds(wait) })
            : t('ctx.log.retryPlain', { attempt }),
        );
        break;
      }
      case 'warning': {
        if (e.code === 'inputNotSent') break;
        const text = firstLine(e.message) || e.code;
        this.#add(e, 'notice', 'attention', () => text);
        break;
      }
      case 'notice': {
        if (e.code === 'chatEvicted') {
          this.#add(e, 'session', 'attention', (t) => t('ctx.log.evicted'));
          break;
        }
        // A restart: why the process ends here (its Stopped and Started lines follow); the conversation
        // says only that approvals are asked again.
        if (e.code === 'toolsRestart' || e.code === 'bypassRestart') {
          const key = e.code === 'toolsRestart' ? 'ctx.log.restartTools' : 'ctx.log.restartBypass';
          this.#add(e, 'session', 'fg', (t) => t(key));
          break;
        }
        if (inConversation(e.code)) break;
        const text = firstLine(e.message) || e.code || '';
        if (text) this.#add(e, 'notice', e.level === 'warning' ? 'attention' : 'muted', () => text);
        break;
      }
      default:
        break;
    }
  }

  #remember(id: string, open: Open): void {
    this.#open.set(id, open);
    if (this.#open.size > OPEN_CAP) {
      const first = this.#open.keys().next().value;
      if (first !== undefined) this.#open.delete(first);
    }
  }
}
