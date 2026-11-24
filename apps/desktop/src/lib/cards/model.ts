// Interaction cards (brief 8.4, docs/design/ui-sessions.md 4): what a request shows and
// which answer a click sends. Options are exactly the ones the runtime supplied, in its
// order and with its labels; "always" options also show the scope they were offered with,
// named exactly. Nothing here picks an answer: answers are built only for the option the
// user clicked. There is no approve-all, and in structured chats no hand-back to a
// terminal (docs/design/chat-structured.md 3): a request nobody answers is denied.

import type { Value } from '$lib/ipc/client';
import type { MessageKey } from '$lib/i18n/index.svelte';
import type {
  InteractionAnswer,
  InteractionKind,
  InteractionOption,
  InteractionRequest,
} from '$lib/runtime/types';

export type CardKind = 'permission' | 'question' | 'plan' | 'elicitation' | 'other';

export function cardKind(kind: InteractionKind): CardKind {
  switch (kind.type) {
    case 'permission':
      return 'permission';
    case 'question':
      return 'question';
    case 'planApproval':
      return 'plan';
    case 'elicitation':
      return 'elicitation';
    default:
      return 'other';
  }
}

/** Where a card stands. Only `open` cards can be answered. */
export type CardStatus =
  | 'open'
  /** The user's answer is on its way. */
  | 'sending'
  | 'answered'
  /** The request closed without an answer from Dardanus (the CLI withdrew it). */
  | 'closed'
  /** Nobody answered in time: the call was denied. */
  | 'expired'
  | 'sessionEnded';

export function isAnswerable(status: CardStatus, expiresAt: number | null, now: number): boolean {
  return status === 'open' && (expiresAt === null || expiresAt > now);
}

// ---------------------------------------------------------------------------------------
// Options

/** The exact names of the four scopes an "always" answer can be saved to (brief 8.4). */
export const SCOPE_LABELS: Readonly<Record<string, MessageKey>> = {
  session: 'card.scope.session',
  localSettings: 'card.scope.localSettings',
  projectSettings: 'card.scope.projectSettings',
  userSettings: 'card.scope.userSettings',
};

/** Where a rule saved to each scope goes (the picker's second line). */
export const SCOPE_WHERE: Readonly<Record<string, MessageKey>> = {
  session: 'card.scope.session.where',
  localSettings: 'card.scope.localSettings.where',
  projectSettings: 'card.scope.projectSettings.where',
  userSettings: 'card.scope.userSettings.where',
};

/** The end of an option's text for each scope ("… in this project, for everyone"). */
export const SCOPE_PHRASE: Readonly<Record<string, MessageKey>> = {
  session: 'card.scope.session.phrase',
  localSettings: 'card.scope.localSettings.phrase',
  projectSettings: 'card.scope.projectSettings.phrase',
  userSettings: 'card.scope.userSettings.phrase',
};

export interface ScopeView {
  /** The scope as the runtime sent it. */
  raw: string;
  /** Its exact name, or null for a scope this build does not know (then `raw` is shown). */
  label: MessageKey | null;
  /** Saved for everyone who clones the repository. */
  shared: boolean;
}

export function scopeView(scope: string | null): ScopeView | null {
  if (scope === null || scope === '') return null;
  return { raw: scope, label: SCOPE_LABELS[scope] ?? null, shared: scope === 'projectSettings' };
}

export type OptionTone = 'primary' | 'outline' | 'danger' | 'ghost';

export interface OptionView {
  option: InteractionOption;
  tone: OptionTone;
  scope: ScopeView | null;
  /**
   * The scopes the user may save this rule to instead (the first is `scope`, the CLI's
   * suggestion); fewer than two: no picker.
   */
  scopes: ScopeView[];
  /** The rules the option saves, as `Tool(content)` (from the CLI's suggestion), or null. */
  rule: string | null;
  /** The option sends the card's message field (deny and cancel kinds carry it). */
  carriesMessage: boolean;
  /** The option sends the card's form (the first allow-kind option of a form card). */
  carriesForm: boolean;
}

export interface OptionGroups {
  /** Allow once, deny, cancel, custom: one row of buttons, in the given order. */
  main: OptionView[];
  /** Allow for the session or always: one per line, with their scope, in the given order. */
  always: OptionView[];
  /** Rule-saving options left out because policy turns them off. */
  hidden: number;
}

/** The option saves permission rules (its suggestion adds, replaces or removes rules). */
export function savesRules(option: Pick<InteractionOption, 'kind' | 'detail'>): boolean {
  if (option.kind !== 'allowSession' && option.kind !== 'allowAlways') return false;
  if (!option.detail) return false;
  try {
    const type = (JSON.parse(option.detail) as { type?: unknown }).type;
    return type === 'addRules' || type === 'replaceRules' || type === 'removeRules';
  } catch {
    return false;
  }
}

export interface OptionPolicy {
  /** `allowManagedPermissionRulesOnly`: leave out the options that save rules. */
  rulesOff?: boolean;
}

export function optionGroups(
  request: Pick<InteractionRequest, 'options' | 'form'>,
  policy: OptionPolicy = {},
): OptionGroups {
  const main: OptionView[] = [];
  const always: OptionView[] = [];
  const hasForm = request.form !== null && request.form !== undefined;
  let primaryTaken = false;
  let hidden = 0;
  for (const option of request.options) {
    if (policy.rulesOff && savesRules(option)) {
      hidden += 1;
      continue;
    }
    const isAllow =
      option.kind === 'allowOnce' || option.kind === 'allowSession' || option.kind === 'allowAlways';
    let tone: OptionTone;
    if (option.kind === 'deny') tone = 'danger';
    else if (option.kind === 'cancel') tone = 'ghost';
    else if (option.kind === 'allowOnce' && !primaryTaken) {
      tone = 'primary';
      primaryTaken = true;
    } else tone = 'outline';
    const view: OptionView = {
      option,
      tone,
      scope: scopeView(option.scope),
      scopes: (option.scopes ?? []).flatMap((s) => {
        const v = scopeView(s);
        return v ? [v] : [];
      }),
      rule: ruleText(option.detail),
      carriesMessage: option.kind === 'deny' || option.kind === 'cancel',
      carriesForm: hasForm && option.kind === 'allowOnce',
    };
    if (isAllow && option.kind !== 'allowOnce') always.push(view);
    else main.push(view);
  }
  return { main, always, hidden };
}

/** The rules of a suggestion (an option's `detail`), as `Tool(content), …`; null without. */
export function ruleText(detail: string | null): string | null {
  if (!detail) return null;
  try {
    const sugg = JSON.parse(detail) as { rules?: { toolName?: unknown; ruleContent?: unknown }[] };
    const rules = (Array.isArray(sugg.rules) ? sugg.rules : []).flatMap((r) => {
      if (typeof r?.toolName !== 'string') return [];
      return [typeof r.ruleContent === 'string' ? `${r.toolName}(${r.ruleContent})` : r.toolName];
    });
    return rules.length > 0 ? rules.join(', ') : null;
  } catch {
    return null;
  }
}

/**
 * The answer for the option the user clicked. `destination` is the scope the user picked
 * for an "always" rule: sent only when the option offers it, never another one.
 */
export function answerFor(
  view: OptionView,
  formValues: Value | null,
  message: string,
  destination: string | null = null,
): InteractionAnswer {
  const text = message.trim();
  const picked =
    destination !== null && view.scopes.some((s) => s.raw === destination) && destination !== view.scope?.raw
      ? destination
      : null;
  return {
    optionId: view.option.id,
    formValues: view.carriesForm ? formValues : null,
    message: view.carriesMessage && text !== '' ? text : null,
    destination: picked,
  };
}

// ---------------------------------------------------------------------------------------
// Payloads (as the runtime's mapper builds them)

type Obj = Record<string, Value>;
const asObj = (v: Value | undefined): Obj | null =>
  v !== null && v !== undefined && typeof v === 'object' && !Array.isArray(v) ? v : null;
const asStr = (v: Value | undefined): string | null => (typeof v === 'string' ? v : null);

export interface PermissionPayload {
  tool: string;
  input: Value;
  /** The MCP server of an MCP tool. */
  server: string | null;
  cwd: string | null;
  agentType: string | null;
}

export function permissionPayload(request: Pick<InteractionRequest, 'payload' | 'title'>): PermissionPayload {
  const p = asObj(request.payload) ?? {};
  const server = asObj(p.mcpServer);
  return {
    tool: asStr(p.toolName) ?? request.title,
    input: p.toolInput ?? null,
    server: asStr(server?.name) ?? null,
    cwd: asStr(p.cwd),
    agentType: asStr(p.agentType),
  };
}

const firstLine = (text: string): string => {
  const line = text.split(/\r?\n/u).find((l) => l.trim() !== '') ?? '';
  return line.length > 240 ? `${line.slice(0, 239)}…` : line;
};

/** One line that says what the tool would do; the full input is shown below it. */
export function toolSummary(tool: string, input: Value): string {
  const f = asObj(input);
  if (!f) return typeof input === 'string' ? firstLine(input) : '';
  const pick = (...keys: string[]) => {
    for (const key of keys) {
      const value = asStr(f[key]);
      if (value) return value;
    }
    return null;
  };
  let summary: string | null;
  switch (tool) {
    case 'Bash':
    case 'PowerShell':
      summary = pick('command');
      break;
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
    case 'Read':
    case 'NotebookEdit':
      summary = pick('file_path', 'notebook_path', 'path');
      break;
    case 'Grep':
    case 'Glob':
      summary = pick('pattern');
      if (summary && asStr(f.path)) summary = `${summary}  in ${asStr(f.path)}`;
      break;
    case 'WebFetch':
      summary = pick('url');
      break;
    case 'WebSearch':
      summary = pick('query');
      break;
    case 'Task':
    case 'Agent':
      summary = pick('description', 'prompt');
      break;
    default:
      summary = pick('command', 'file_path', 'path', 'url', 'query', 'description', 'prompt', 'name');
      if (!summary)
        summary =
          Object.values(f)
            .map((v) => asStr(v))
            .find((v) => v) ?? null;
  }
  return summary ? firstLine(summary) : '';
}

/** The tool input as indented JSON, the "full input" every card shows. */
export function prettyJson(value: Value): string {
  try {
    return JSON.stringify(value, null, 2) ?? 'null';
  } catch {
    return String(value);
  }
}

/** The plan text of an ExitPlanMode card. */
export function planText(request: Pick<InteractionRequest, 'payload'>): string {
  const p = asObj(request.payload) ?? {};
  const input = asObj(p.toolInput);
  return asStr(input?.plan) ?? asStr(p.plan) ?? '';
}

export interface ElicitationPayload {
  server: string;
  message: string | null;
  /** "form" or "url". */
  mode: string;
  url: string | null;
}

export function elicitationPayload(
  request: Pick<InteractionRequest, 'payload' | 'title'>,
): ElicitationPayload {
  const p = asObj(request.payload) ?? {};
  return {
    server: asStr(p.mcpServerName) || request.title,
    message: asStr(p.message),
    mode: asStr(p.mode) ?? 'form',
    url: asStr(p.url),
  };
}

/**
 * What the card is about, in one line: the tool for permissions, the first question, the
 * plan's first line, the MCP server of an elicitation. Raw tool names (AskUserQuestion,
 * ExitPlanMode) are not shown as titles.
 */
export function cardHeadline(
  request: Pick<InteractionRequest, 'kind' | 'title' | 'payload' | 'form'>,
): string {
  switch (cardKind(request.kind)) {
    case 'permission':
      return permissionPayload(request).tool;
    case 'question': {
      const props = asObj(asObj(request.form ?? null)?.properties);
      const first = props ? asObj(Object.values(props)[0]) : null;
      return asStr(first?.title) ?? request.title;
    }
    case 'plan': {
      const line = planText(request)
        .split(/\r?\n/u)
        .map((l) => l.replace(/^#+\s*/u, '').trim())
        .find((l) => l !== '');
      return line ? (line.length > 120 ? `${line.slice(0, 119)}…` : line) : request.title;
    }
    case 'elicitation':
      return elicitationPayload(request).server;
    default:
      return request.title;
  }
}

/**
 * Requests this build cannot show, or that offer no option: they are shown read-only and
 * the CLI denies the call when it times out (nothing is ever approved by the app).
 */
export function cannotAnswer(request: Pick<InteractionRequest, 'kind' | 'options'>): boolean {
  return cardKind(request.kind) === 'other' || request.options.length === 0;
}
