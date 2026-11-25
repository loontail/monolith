// A card in place of the composer (docs/design/redesign/chat.md 2.13, 2.18): which card a request is,
// its title, the lines under it, what "Always allow…" offers, and when a key may answer it. Pure:
// the cards of components/cards draw it, and nothing here answers anything. Every answer is built
// for the option the user clicked (model.ts `answerFor`), after the card was on screen SETTLE_MS.

import type { Value } from '$lib/ipc/client';
import type { MessageKey } from '$lib/i18n/index.svelte';
import { questionsOf } from './question';
import { visibleText } from './visibleText';
import type { InteractionOption, InteractionRequest } from '$lib/runtime/types';
import {
  askedBecause,
  cardGuard,
  cardKind,
  elicitationPayload,
  folderSuggestion,
  optionGroups,
  permissionPayload,
  ruleText,
  suggestedMode,
  type CardGuard,
  type OptionPolicy,
  type OptionView,
  type PermissionPayload,
} from './model';

/** How long a card is on screen before a click or a key answers it (DS `Gate`). */
export const SETTLE_MS = 700;

/** The card a request is drawn as. */
export type DecisionKind = 'permission' | 'question' | 'plan' | 'elicitation' | 'unknown';

/** A request Monolith cannot show, or one without anything to choose, is `unknown`: only Deny. */
export function decisionKind(request: Pick<InteractionRequest, 'kind' | 'options' | 'form'>): DecisionKind {
  const kind = cardKind(request.kind);
  if (kind === 'other' || request.options.length === 0) return 'unknown';
  if (kind === 'question' && (request.form === null || request.form === undefined)) return 'unknown';
  return kind;
}

/** What a permission card asks for: `payload.toolKind`, by the tool's name for a card without it. */
export type AskKind =
  'bash' | 'edit' | 'write' | 'read' | 'search' | 'web' | 'mcp' | 'task' | 'skill' | 'workflow' | 'other';

const KINDS: ReadonlySet<string> = new Set([
  'bash',
  'edit',
  'write',
  'read',
  'search',
  'web',
  'mcp',
  'task',
  'skill',
  'workflow',
]);

const BY_NAME: Readonly<Record<string, AskKind>> = {
  Bash: 'bash',
  PowerShell: 'bash',
  Edit: 'edit',
  MultiEdit: 'edit',
  NotebookEdit: 'edit',
  Write: 'write',
  Read: 'read',
  Grep: 'search',
  Glob: 'search',
  WebFetch: 'web',
  WebSearch: 'web',
  Task: 'task',
  Agent: 'task',
  Skill: 'skill',
  Workflow: 'workflow',
};

export function askKind(request: Pick<InteractionRequest, 'payload' | 'title'>): AskKind {
  const raw = obj(request.payload)?.toolKind;
  if (typeof raw === 'string' && KINDS.has(raw)) return raw as AskKind;
  const p = permissionPayload(request);
  if (p.server || p.tool.startsWith('mcp__')) return 'mcp';
  return BY_NAME[p.tool] ?? 'other';
}

type Obj = Record<string, Value>;
function obj(v: Value | undefined | null): Obj | null {
  return v !== null && v !== undefined && typeof v === 'object' && !Array.isArray(v) ? v : null;
}
const str = (v: Value | undefined): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);

/** The last part of a path, either slash. */
export function fileName(path: string): string {
  const parts = path.split(/[\\/]/u).filter((p) => p !== '');
  return parts.at(-1) ?? path;
}

/** An MCP tool's own name: `mcp__tracker__create_issue` is `create_issue`. */
export function mcpTool(tool: string): string {
  const m = /^mcp__[^_]+(?:_[^_]+)*?__(.+)$/u.exec(tool);
  return m?.[1] ?? tool;
}

/** The server of an MCP tool: its card's, else the middle of `mcp__<server>__<tool>`. */
export function mcpServer(p: Pick<PermissionPayload, 'tool' | 'server'>): string {
  if (p.server) return p.server;
  const m = /^mcp__(.+?)__/u.exec(p.tool);
  return m?.[1] ?? p.tool;
}

/** A title in words: the key and what fills it. */
export interface Words {
  key: MessageKey;
  values?: Record<string, string>;
}

/** The files an edit-like input changes. */
function editedFiles(input: Value): string[] {
  const f = obj(input);
  const path = str(f?.file_path) ?? str(f?.notebook_path) ?? str(f?.path);
  return path ? [path] : [];
}

/** A permission card's title (2.13 table). */
export function askTitle(request: Pick<InteractionRequest, 'payload' | 'title'>): Words {
  const p = permissionPayload(request);
  switch (askKind(request)) {
    case 'bash':
      return { key: 'card.title.bash' };
    case 'edit':
    case 'write': {
      const files = editedFiles(p.input);
      const write = askKind(request) === 'write';
      if (files.length !== 1) return { key: 'card.title.edits' };
      return {
        key: write ? 'card.title.write' : 'card.title.edit',
        values: { file: fileName(files[0] ?? '') },
      };
    }
    case 'read':
      return { key: 'card.title.read' };
    case 'search':
      return { key: 'card.title.search' };
    case 'web':
      return {
        key:
          str(obj(p.input)?.query) && !str(obj(p.input)?.url) ? 'card.title.webSearch' : 'card.title.fetch',
      };
    case 'mcp':
      return {
        key: 'card.title.mcp',
        values: {
          tool: p.displayName && p.displayName !== p.tool ? p.displayName : mcpTool(p.tool),
          server: mcpServer(p),
        },
      };
    case 'task':
      return { key: 'card.title.task' };
    case 'skill':
      return { key: 'card.title.skill' };
    case 'workflow':
      return { key: 'card.title.workflow' };
    default:
      return { key: 'card.title.other', values: { name: p.displayName ?? p.tool } };
  }
}

/** Translates a message key with its values (the i18n store's `t`). */
type Translate = (key: MessageKey, values?: Record<string, string | number>) => string;

/**
 * A card's title as it shows (chat.md 2.13, 2.18), hidden characters as codes: what a permission
 * asks, the question shown first, "Approve this plan?", a server's own title. The live region says
 * it when a card opens.
 */
export function cardTitle(
  request: Pick<InteractionRequest, 'kind' | 'options' | 'form' | 'payload' | 'title'>,
  t: Translate,
): string {
  switch (decisionKind(request)) {
    case 'permission': {
      const words = askTitle(request);
      return visibleText(t(words.key, words.values));
    }
    case 'question':
      return visibleText(questionsOf(request)[0]?.text ?? request.title);
    case 'plan':
      return t('card.title.plan');
    case 'elicitation': {
      const e = elicitationPayload(request);
      return visibleText(
        e.displayTitle ?? t('card.title.elicitation', { server: e.displayName ?? e.server }),
      );
    }
    case 'unknown':
      return t('card.title.unknown', { agent: t('line.agent') });
  }
}

/** One line under a card's title, only where it is true. */
export type CardLine =
  /** A subagent asks, by its title. */
  | { kind: 'agent'; agent: string }
  /** It runs outside the chat's folder. */
  | { kind: 'cwd'; folder: string }
  /** Its path is outside the project. */
  | { kind: 'outside'; path: string }
  /** An MCP server asks, and where it is configured. */
  | { kind: 'server'; name: string; source: string | null }
  /** An ask rule matched: where it is set, and the rule. */
  | { kind: 'rule'; source: string; sourceKey: MessageKey | null; rule: string }
  /** The CLI's own reason. */
  | { kind: 'reason'; reason: string }
  /** Why no key approves it. */
  | { kind: 'guard'; why: 'hidden' | 'interaction' | 'defaultToNo' };

/** Two paths are the same folder, whatever the slashes, case and trailing separator. */
function samePath(a: string, b: string): boolean {
  const norm = (s: string) => s.replaceAll('\\', '/').replace(/\/+$/u, '').toLowerCase();
  return norm(a) === norm(b);
}

export interface LineFacts {
  /** The chat's folder. */
  cwd: string | null;
  /** The subagent that asks, by its title; null for the chat itself. */
  agent: string | null;
}

/** The lines of a permission card (2.13), in the order they show. */
export function cardLines(
  request: Pick<InteractionRequest, 'kind' | 'payload' | 'title'>,
  facts: LineFacts,
): CardLine[] {
  if (cardKind(request.kind) !== 'permission') return [];
  const p = permissionPayload(request);
  const out: CardLine[] = [];
  if (facts.agent) out.push({ kind: 'agent', agent: facts.agent });
  if (p.cwd && facts.cwd && !samePath(p.cwd, facts.cwd)) out.push({ kind: 'cwd', folder: p.cwd });
  if (p.blockedPath) out.push({ kind: 'outside', path: p.blockedPath });
  if (p.server) out.push({ kind: 'server', name: p.server, source: p.serverSource });
  const because = askedBecause(p);
  if (because?.kind === 'rule') out.push(because);
  else if (because && p.decisionReasonType !== 'mode' && p.decisionReasonType !== 'workingDir')
    out.push(because);
  const guard = cardGuard(request);
  if (guard.why) out.push({ kind: 'guard', why: guard.why });
  return out;
}

// ---------------------------------------------------------------------------------------
// "Always allow…"

/** One way to save a suggestion: a scope the request offered for it. */
export interface AlwaysRow {
  optionId: string;
  /** The scope sent with the answer (one of the option's own). */
  scope: string;
  /** Its words: a scope's sentence, a mode in a scope, a folder. */
  words: RowWords;
  /** Saved for everyone who uses the repository: asks once more. */
  everyone: boolean;
  /** Where it is saved, for the tooltip; null: nowhere but in the chat. */
  file: MessageKey | null;
}

export type RowWords =
  | { kind: 'scope'; key: MessageKey }
  /** A scope, a mode or a folder this build has no words for: as the runtime sent it. */
  | { kind: 'text'; text: string }
  /** "Accept edits in this chat": a mode's words (or its name), the scope's. */
  | { kind: 'mode'; mode: MessageKey | string; scope: MessageKey | string };

/** The rows of one suggestion, under a label: its rules in mono, "Mode", or "Folder". */
export interface AlwaysGroup {
  kind: 'rule' | 'mode' | 'folder';
  /** The rules (`Bash(npm test:*)`) of a rule group. */
  rule: string | null;
  rows: AlwaysRow[];
}

const SCOPE_WORDS: Readonly<Record<string, MessageKey>> = {
  session: 'card.scope.session',
  localSettings: 'card.scope.localSettings',
  projectSettings: 'card.scope.projectSettings',
  userSettings: 'card.scope.userSettings',
};

/** A scope at the end of a sentence ("Accept edits in this chat"). */
const SCOPE_PHRASE: Readonly<Record<string, MessageKey>> = {
  session: 'card.scope.session.phrase',
  localSettings: 'card.scope.localSettings.phrase',
  projectSettings: 'card.scope.projectSettings.phrase',
  userSettings: 'card.scope.userSettings.phrase',
};

const SCOPE_FILE: Readonly<Record<string, MessageKey>> = {
  localSettings: 'card.scope.localSettings.file',
  projectSettings: 'card.scope.projectSettings.file',
  userSettings: 'card.scope.userSettings.file',
};

const MODE_WORDS: Readonly<Record<string, MessageKey>> = {
  default: 'card.mode.default',
  acceptEdits: 'card.mode.acceptEdits',
  plan: 'card.mode.plan',
  auto: 'card.mode.auto',
  bypassPermissions: 'card.mode.bypass',
};

/** Where an "always" answer was saved, in words ("In this project, for me"); the scope as sent else. */
export function scopeName(scope: string, t: Translate): string {
  const key = SCOPE_WORDS[scope];
  return key ? t(key) : scope;
}

/** The scopes an option offers, in the runtime's order: its picker's, else its own. */
function scopesOf(option: InteractionOption): string[] {
  const all = option.scopes && option.scopes.length > 0 ? option.scopes : option.scope ? [option.scope] : [];
  return all.filter((s, i) => s !== '' && all.indexOf(s) === i);
}

function scopeWords(scope: string): RowWords {
  const key = SCOPE_WORDS[scope];
  return key ? { kind: 'scope', key } : { kind: 'text', text: scope };
}

/**
 * What "Always allow…" offers: per suggestion of the request, a label and its scopes, in the
 * runtime's order. Nothing is offered that the request did not offer; under managed-only rules
 * the rule-saving ones are left out, and a card the user must answer himself offers none.
 */
export function alwaysGroups(
  request: Pick<InteractionRequest, 'options' | 'form' | 'kind' | 'payload' | 'title'>,
  policy: OptionPolicy = {},
): AlwaysGroup[] {
  const p = permissionPayload(request);
  const groups = optionGroups(request, { ...policy, onlyOnce: policy.onlyOnce || p.requiresUserInteraction });
  return groups.always.flatMap((view): AlwaysGroup[] => {
    const option = view.option;
    const mode = suggestedMode(option);
    if (mode !== null) {
      return [
        {
          kind: 'mode',
          rule: null,
          rows: scopesOf(option).map((scope) => ({
            optionId: option.id,
            scope,
            words: { kind: 'mode', mode: MODE_WORDS[mode] ?? mode, scope: SCOPE_PHRASE[scope] ?? scope },
            everyone: scope === 'projectSettings',
            file: SCOPE_FILE[scope] ?? null,
          })),
        },
      ];
    }
    const folders = folderSuggestion(option);
    if (folders !== null) {
      return [
        {
          kind: 'folder',
          rule: null,
          rows: scopesOf(option).map((scope) => ({
            optionId: option.id,
            scope,
            words: { kind: 'text', text: folders.join(', ') },
            everyone: scope === 'projectSettings',
            file: SCOPE_FILE[scope] ?? null,
          })),
        },
      ];
    }
    const rule = ruleText(option.detail);
    if (rule === null) return [];
    return [
      {
        kind: 'rule',
        rule,
        rows: scopesOf(option).map((scope) => ({
          optionId: option.id,
          scope,
          words: scopeWords(scope),
          everyone: scope === 'projectSettings',
          file: SCOPE_FILE[scope] ?? null,
        })),
      },
    ];
  });
}

/** The option an "Always allow…" row answers with. */
export function alwaysView(
  request: Pick<InteractionRequest, 'options' | 'form'>,
  optionId: string,
  policy: OptionPolicy = {},
): OptionView | null {
  return optionGroups(request, policy).always.find((v) => v.option.id === optionId) ?? null;
}

// ---------------------------------------------------------------------------------------
// Keys

/**
 * A key may answer: the card was on screen SETTLE_MS since it came or changed, and, for an
 * approval, nothing guards it (a permission card that the user must answer himself, that holds
 * hidden characters or that the CLI suggests denying takes no key that approves).
 */
export function canKey(guard: Pick<CardGuard, 'keyApprove'> | null, settledAt: number, now: number): boolean {
  if (now - settledAt < SETTLE_MS) return false;
  return guard === null || guard.keyApprove;
}

/** The server an elicitation names in its title: its display name, else its own. */
export function serverName(request: Pick<InteractionRequest, 'payload' | 'title'>): string {
  const e = elicitationPayload(request);
  return e.displayName ?? e.server;
}
