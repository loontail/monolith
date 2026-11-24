// Interaction cards (brief 8.4, docs/design/ui-sessions.md 4): what a request shows and
// which answer a click sends. Options are exactly the ones the runtime supplied, in its
// order and with its labels; "always" options also show the scope they were offered with,
// named exactly. Nothing here picks an answer: answers are built only for the option the
// user clicked. There is no approve-all, and in structured chats no hand-back to a
// terminal (docs/design/chat-structured.md 3): a request nobody answers is denied.

import { workflowPlan } from '$lib/activity/workflow';
import type { Value } from '$lib/ipc/client';
import type { MessageKey } from '$lib/i18n/index.svelte';
import { valueHasHidden } from './visibleText';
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

/**
 * The card-variant registry's key (components/cards/variants.ts): the card's kind, or a tool
 * whose permission card has a body of its own. W3-01c: a Workflow call's card shows the
 * workflow's name, its planned phases and a usage caution. Its options stay the runtime's;
 * only the body differs, and everything else (keys, focus, rules) stays a permission card's.
 */
export type CardVariantKey = CardKind | 'workflow';

export function cardVariant(request: Pick<InteractionRequest, 'kind' | 'payload' | 'title'>): CardVariantKey {
  const kind = cardKind(request.kind);
  if (kind === 'permission' && permissionPayload(request).tool === 'Workflow') return 'workflow';
  return kind;
}

/** Where a card stands. Only `open` cards can be answered. */
export type CardStatus =
  | 'open'
  /** The user's answer is on its way. */
  | 'sending'
  | 'answered'
  /** The request closed without an answer from Monolith (the CLI withdrew it). */
  | 'closed'
  /** Nobody answered in time: the call was denied. */
  | 'expired'
  | 'sessionEnded'
  /** A URL-mode elicitation the MCP server confirmed while it was open (W3-07). */
  | 'completed';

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
  /**
   * `requires_user_interaction` on a permission card: no session or always option (the
   * runtime already leaves them out; this is the view's own check).
   */
  onlyOnce?: boolean;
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
    if (policy.onlyOnce && (option.kind === 'allowSession' || option.kind === 'allowAlways')) continue;
    const isAllow =
      option.kind === 'allowOnce' || option.kind === 'allowSession' || option.kind === 'allowAlways';
    let tone: OptionTone;
    // "Keep planning" refuses nothing dangerous: a neutral button (ux-audit P1-6).
    if (option.kind === 'deny' && option.id === 'keep-planning') tone = 'outline';
    else if (option.kind === 'deny') tone = 'danger';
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
  interrupt = false,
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
    // "Deny and stop": only a deny ends the turn with it (the runtime refuses it elsewhere).
    interrupt: interrupt && view.option.kind === 'deny',
  };
}

// ---------------------------------------------------------------------------------------
// Payloads (as the runtime's mapper builds them)

type Obj = Record<string, Value>;
const asObj = (v: Value | undefined): Obj | null =>
  v !== null && v !== undefined && typeof v === 'object' && !Array.isArray(v) ? v : null;
const asStr = (v: Value | undefined): string | null => (typeof v === 'string' ? v : null);

export interface AskRule {
  /** Where the rule is set (`localSettings`, `policySettings`, ...). */
  source: string;
  toolName: string;
  ruleContent: string | null;
}

export interface PermissionPayload {
  tool: string;
  input: Value;
  /** The MCP server of an MCP tool. */
  server: string | null;
  /** Where that server is configured (trust this, not its name). */
  serverSource: string | null;
  cwd: string | null;
  agentType: string | null;
  /** The subagent the request comes from (its task id). */
  agentId: string | null;
  toolUseId: string | null;
  parentToolUseId: string | null;
  /** The CLI's own copy for the request (`title`, `display_name`, `description`). */
  displayTitle: string | null;
  displayName: string | null;
  description: string | null;
  /** Why the CLI asks, and the class of that reason (`rule`, `mode`, `workingDir`, ...). */
  decisionReason: string | null;
  decisionReasonType: string | null;
  blockedPath: string | null;
  matchedAskRule: AskRule | null;
  /** The card is the place to answer: no session or always option, no key approves. */
  requiresUserInteraction: boolean;
  /** The CLI's `default_to_no` (also set for hidden characters): the card opens on Deny. */
  defaultToNo: boolean;
  /** The input holds hidden or zero-width characters (shown as tokens). */
  hiddenCharacters: boolean;
  /** `canUseTool` for the stdio permission host (chats); null for hook requests. */
  route: string | null;
}

const clean = (v: Value | undefined): string | null => {
  const s = asStr(v)?.trim();
  return s ? s : null;
};

export function permissionPayload(request: Pick<InteractionRequest, 'payload' | 'title'>): PermissionPayload {
  const p = asObj(request.payload) ?? {};
  const server = asObj(p.mcpServer);
  const rule = asObj(p.matchedAskRule);
  const input = p.toolInput ?? null;
  return {
    tool: asStr(p.toolName) ?? request.title,
    input,
    server: asStr(server?.name) ?? null,
    serverSource: clean(server?.source),
    cwd: asStr(p.cwd),
    agentType: asStr(p.agentType),
    agentId: clean(p.agentId),
    toolUseId: clean(p.toolUseId),
    parentToolUseId: clean(p.parentToolUseId),
    displayTitle: clean(p.displayTitle),
    displayName: clean(p.displayName),
    description: clean(p.description),
    decisionReason: clean(p.decisionReason),
    decisionReasonType: clean(p.decisionReasonType),
    blockedPath: clean(p.blockedPath),
    matchedAskRule:
      rule && clean(rule.toolName)
        ? {
            source: clean(rule.source) ?? '',
            toolName: clean(rule.toolName) ?? '',
            ruleContent: clean(rule.ruleContent),
          }
        : null,
    requiresUserInteraction: p.requiresUserInteraction === true,
    defaultToNo: p.defaultToNo === true,
    // The runtime's flag, and the view's own check of the input it shows.
    hiddenCharacters: p.hiddenCharacters === true || valueHasHidden(input),
    route: asStr(p.route),
  };
}

/** Where an ask rule is set, as the end of "Asked because of a rule …". */
export const RULE_SOURCE: Readonly<Record<string, MessageKey>> = {
  localSettings: 'card.ruleSource.localSettings',
  projectSettings: 'card.ruleSource.projectSettings',
  userSettings: 'card.ruleSource.userSettings',
  policySettings: 'card.ruleSource.policySettings',
  flagSettings: 'card.ruleSource.flagSettings',
  cliArg: 'card.ruleSource.cliArg',
  session: 'card.ruleSource.session',
  command: 'card.ruleSource.command',
};

/** Why the card asks, in one line: the ask rule that matched, else the CLI's reason. */
export type AskedBecause =
  | { kind: 'rule'; source: string; sourceKey: MessageKey | null; rule: string }
  | { kind: 'reason'; reason: string }
  | null;

export function askedBecause(p: PermissionPayload): AskedBecause {
  const r = p.matchedAskRule;
  if (r) {
    const rule = r.ruleContent ? `${r.toolName}(${r.ruleContent})` : r.toolName;
    return { kind: 'rule', source: r.source, sourceKey: RULE_SOURCE[r.source] ?? null, rule };
  }
  return p.decisionReason ? { kind: 'reason', reason: p.decisionReason } : null;
}

/**
 * How carefully a card takes its answer. A permission card that needs the user's own
 * interaction, holds hidden characters or came with `default_to_no` opens on Deny (Deny is
 * its default button) and no key approves it; `requires_user_interaction` also turns off
 * key approval on the other kinds.
 */
export interface CardGuard {
  /** Enter and the number keys may approve. */
  keyApprove: boolean;
  /** Deny is the default action: styled first, focused when the card is. */
  denyFirst: boolean;
  /** Why (for the card's note). */
  why: 'interaction' | 'hidden' | 'defaultToNo' | null;
}

export function cardGuard(request: Pick<InteractionRequest, 'kind' | 'payload' | 'title'>): CardGuard {
  const p = permissionPayload(request);
  const permission = cardKind(request.kind) === 'permission';
  const why = p.requiresUserInteraction
    ? 'interaction'
    : permission && p.hiddenCharacters
      ? 'hidden'
      : permission && p.defaultToNo
        ? 'defaultToNo'
        : null;
  const careful = permission && why !== null;
  return { keyApprove: !careful && !p.requiresUserInteraction, denyFirst: careful, why };
}

/**
 * The option a key answers on a focused card (ux-audit P0-4), or null: Enter is the first
 * allow-once, Esc the first deny, 1-4 the approve options in the order shown (allow once,
 * then the session and always ones). Without key approval only Esc answers.
 */
export function keyOption(
  key: string,
  groups: Pick<OptionGroups, 'main' | 'always'>,
  guard: Pick<CardGuard, 'keyApprove'>,
  numbers = true,
): OptionView | null {
  if (key === 'Escape') return groups.main.find((v) => v.option.kind === 'deny') ?? null;
  if (!guard.keyApprove) return null;
  if (key === 'Enter') return groups.main.find((v) => v.option.kind === 'allowOnce') ?? null;
  if (numbers && /^[1-4]$/u.test(key)) return keyedOptions(groups)[Number(key) - 1] ?? null;
  return null;
}

/** The options the number keys 1-4 answer, in order. */
export function keyedOptions(groups: Pick<OptionGroups, 'main' | 'always'>): OptionView[] {
  return [...groups.main.filter((v) => v.option.kind === 'allowOnce'), ...groups.always].slice(0, 4);
}

/** The countdown shows only in the last 10 minutes before the request is denied. */
export const COUNTDOWN_FROM_MS = 10 * 60_000;

/** "m:ss" left before the request is denied, in its last 10 minutes; null before. */
export function countdown(expiresAt: number | null, now: number): string | null {
  if (expiresAt === null) return null;
  const ms = expiresAt - now;
  if (ms > COUNTDOWN_FROM_MS) return null;
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** The folders an `addDirectories` suggestion adds ("Add this folder to the chat"), or null. */
export function folderSuggestion(option: Pick<InteractionOption, 'detail'>): string[] | null {
  if (!option.detail) return null;
  try {
    const sugg = JSON.parse(option.detail) as { type?: unknown; directories?: unknown };
    if (sugg.type !== 'addDirectories' || !Array.isArray(sugg.directories)) return null;
    const dirs = sugg.directories.filter((d): d is string => typeof d === 'string' && d !== '');
    return dirs.length > 0 ? dirs : null;
  } catch {
    return null;
  }
}

/** The mode a `setMode` suggestion switches to, or null. */
export function suggestedMode(option: Pick<InteractionOption, 'detail'>): string | null {
  if (!option.detail) return null;
  try {
    const sugg = JSON.parse(option.detail) as { type?: unknown; mode?: unknown };
    return sugg.type === 'setMode' && typeof sugg.mode === 'string' ? sugg.mode : null;
  } catch {
    return null;
  }
}

/** The modes a plan can continue in after Approve (ux-audit P1-6). */
export type PlanMode = 'default' | 'acceptEdits' | 'auto';
export const PLAN_MODES: readonly PlanMode[] = ['default', 'acceptEdits', 'auto'];

export interface PlanApproval {
  /** The card's option the answer uses. */
  optionId: string;
  /** A `set_permission_mode` sent right after that answer, on the same click; null: none. */
  thenMode: PlanMode | null;
}

/**
 * How "Approve" continues in `mode`: the CLI's own option for that mode when it offered one
 * (its `setMode` suggestion), else the plain approve and a mode change on the same click.
 */
export function planApproval(
  request: Pick<InteractionRequest, 'options'>,
  mode: PlanMode,
): PlanApproval | null {
  const approve = request.options.find((o) => o.id === 'approve');
  const own = request.options.find((o) => o.kind === 'allowSession' && suggestedMode(o) === mode);
  if (own) return { optionId: own.id, thenMode: null };
  return approve ? { optionId: approve.id, thenMode: mode } : null;
}

/**
 * Free text after a question's "Other…" (ux-audit P1-6) goes as the answer: V1 saw the CLI
 * take an answer outside the offered labels (spike-v1.md, b1-main:67: "Green" to a Red/Blue
 * question). The card offers it where the form does (`FormField.freeText`); without it, the
 * user's own words go with Decline.
 */
export const QUESTION_FREE_TEXT_VERIFIED = true;

/**
 * The form values with each question's "Other…" text: in place of a single choice, beside
 * the picked ones where several may be picked. A question without its own text keeps its
 * choice. Only with QUESTION_FREE_TEXT_VERIFIED.
 */
export function withOtherAnswers(
  values: Readonly<Record<string, Value>>,
  other: Readonly<Record<string, string>>,
  verified = QUESTION_FREE_TEXT_VERIFIED,
): Record<string, Value> {
  if (!verified) return { ...values };
  const out: Record<string, Value> = { ...values };
  for (const [key, raw] of Object.entries(other)) {
    const text = raw.trim();
    if (text === '') continue;
    const picked = out[key];
    out[key] = Array.isArray(picked) ? [...picked.filter((v) => v !== text), text] : text;
  }
  return out;
}

/** A long text cut for a view: at most `lines` lines and `chars` characters until "Show all". */
export const CODE_LINE_CAP = 400;
export const CODE_CHAR_CAP = 20_000;

export function capText(
  text: string,
  lines = CODE_LINE_CAP,
  chars = CODE_CHAR_CAP,
): { text: string; more: boolean; lines: number } {
  let count = 1;
  let cut = -1;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) !== 10) continue;
    if (count === lines && cut < 0) cut = i;
    count++;
  }
  let end = cut < 0 ? text.length : cut;
  if (end > chars) end = chars;
  return { text: end < text.length ? text.slice(0, end) : text, more: end < text.length, lines: count };
}

/** The command or target a permission card shows in full above its input. */
export function commandText(tool: string, input: Value): string {
  const f = asObj(input);
  if ((tool === 'Bash' || tool === 'PowerShell') && f) {
    const command = asStr(f.command);
    if (command) return command;
  }
  return toolSummary(tool, input);
}

/**
 * Bash and Read show their whole request in their command line: their full input starts
 * closed. Edits start open (a big diff starts collapsed inside, with its size).
 */
export function inputStartsOpen(tool: string): boolean {
  return !['Bash', 'PowerShell', 'Read'].includes(tool);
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
  /**
   * Which channel the request came on (W3-07): `elicitation` for the chat's own stdin (the
   * `elicitation` control request), `hook` for the bridge's Elicitation hook.
   */
  route: 'elicitation' | 'hook';
  /** The server's permission display copy (`_meta['anthropic/permissionDisplay']`), cleaned. */
  displayTitle: string | null;
  displayName: string | null;
  description: string | null;
  /** The form's field order as the server listed it. */
  propertyOrder: string[];
  /** A URL-mode request's id: its `elicitationCompleted` names it. */
  elicitationId: string | null;
}

export function elicitationPayload(
  request: Pick<InteractionRequest, 'payload' | 'title'>,
): ElicitationPayload {
  const p = asObj(request.payload) ?? {};
  const order = Array.isArray(p.propertyOrder)
    ? p.propertyOrder.filter((k): k is string => typeof k === 'string')
    : [];
  return {
    server: asStr(p.mcpServerName) || request.title,
    message: asStr(p.message),
    mode: asStr(p.mode) ?? 'form',
    url: asStr(p.url),
    route: p.route === 'elicitation' ? 'elicitation' : 'hook',
    displayTitle: asStr(p.displayTitle),
    displayName: asStr(p.displayName),
    description: asStr(p.description),
    propertyOrder: order,
    elicitationId: asStr(p.elicitationId),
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
    case 'permission': {
      // The CLI's own sentence ("Claude wants to read foo.txt", B13), else the tool (a
      // Workflow with the name its input gives, W3-01c).
      const p = permissionPayload(request);
      if (p.displayTitle) return p.displayTitle;
      const name = p.tool === 'Workflow' ? workflowPlan(p.input).name : '';
      return name || p.tool;
    }
    case 'question': {
      // Not the first question itself: the form shows it right below (ux-audit P1-6).
      const props = asObj(asObj(request.form ?? null)?.properties);
      const fields = props ? Object.values(props).map((v) => asObj(v)) : [];
      const first = fields[0] ?? null;
      const shared = permissionPayload(request).displayTitle;
      if (shared) return shared;
      if (fields.length === 1) return asStr(first?.description) ?? asStr(first?.title) ?? request.title;
      const joined = fields
        .map((f) => asStr(f?.description) ?? asStr(f?.title) ?? '')
        .filter((s) => s !== '')
        .join(' · ');
      return joined || request.title;
    }
    case 'plan': {
      const line = planText(request)
        .split(/\r?\n/u)
        .map((l) => l.replace(/^#+\s*/u, '').trim())
        .find((l) => l !== '');
      return line ? (line.length > 120 ? `${line.slice(0, 119)}…` : line) : request.title;
    }
    case 'elicitation': {
      const e = elicitationPayload(request);
      return e.displayTitle ?? e.displayName ?? e.server;
    }
    default:
      return request.title;
  }
}

/** What a tool's call asks for, in Monolith's words (2.1.331 sends no `title`, V1 F16). */
const TOOL_ASK: Readonly<Record<string, MessageKey>> = {
  Bash: 'card.ask.command',
  PowerShell: 'card.ask.command',
  Read: 'card.ask.read',
  Edit: 'card.ask.edit',
  MultiEdit: 'card.ask.edit',
  Write: 'card.ask.write',
  NotebookEdit: 'card.ask.notebook',
  Glob: 'card.ask.search',
  Grep: 'card.ask.search',
  WebFetch: 'card.ask.fetch',
  WebSearch: 'card.ask.webSearch',
  Skill: 'card.ask.skill',
  Agent: 'card.ask.agent',
  Task: 'card.ask.agent',
};

/**
 * A permission card's title without the CLI's own sentence: its display name when that is not
 * just the tool's, else what the tool does; null when the tool's name says it best (a
 * Workflow's name, an MCP tool).
 */
export function askTitle(
  p: Pick<PermissionPayload, 'tool' | 'displayTitle' | 'displayName'>,
): { text: string } | { key: MessageKey } | null {
  if (p.displayTitle) return null;
  if (p.displayName && p.displayName !== p.tool) return { text: p.displayName };
  const key = TOOL_ASK[p.tool];
  return key ? { key } : null;
}

/**
 * The line under the command or path: the CLI's description, else the one the call carries
 * (Bash's `description`); null when it only repeats what is shown above it (V1: the command
 * itself, or the path with `~` for the home folder).
 */
export function askDescription(p: Pick<PermissionPayload, 'tool' | 'input' | 'description'>): string | null {
  const own = asStr(asObj(p.input)?.description)?.trim() ?? '';
  const text = p.description ?? (own === '' ? null : own);
  if (text === null) return null;
  const fold = (t: string) => t.replaceAll('\\', '/').toLowerCase();
  const shown = fold(commandText(p.tool, p.input));
  const said = fold(text);
  const repeats = said.startsWith('~') ? shown.endsWith(said.slice(1)) : shown === said;
  return repeats ? null : text;
}

/**
 * Requests this build cannot show, or that offer no option: they are shown read-only and
 * the CLI denies the call when it times out (nothing is ever approved by the app).
 */
export function cannotAnswer(request: Pick<InteractionRequest, 'kind' | 'options'>): boolean {
  return cardKind(request.kind) === 'other' || request.options.length === 0;
}
