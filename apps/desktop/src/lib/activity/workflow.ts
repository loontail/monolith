// What a Workflow call plans: its name, its description and its planned phases (each with the line
// that says what it does, when the script has one), read from the call's own input. A Workflow script must begin with a literal `export const meta = { name,
// description, phases? }` (Agent SDK `WorkflowInput`; workflows.md "What the saved script
// looks like"), so the plan is read from that literal only: nothing runs, nothing is
// guessed. A call by `name` or `scriptPath` carries no script, so its phases are unknown
// (the card says so). How the run's phases stand comes with its task's progress
// (lib/agents/phases.ts).

import type { Value } from '$lib/ipc/client';

/** The most phases shown; a longer list ends with "and N more". */
export const MAX_PHASES = 24;
const MAX_TEXT = 200;

export interface WorkflowPlan {
  /** `meta.name`, else the call's `name`, else the script file's name ('' when none). */
  name: string;
  /** `meta.description`, when the script has one. */
  description: string | null;
  /** The planned phases in order, or null when the input does not say (no script, no list). */
  phases: string[] | null;
  /** What each of them does (`detail`), beside `phases`; null where the script does not say. */
  details: (string | null)[] | null;
  /** More phases than MAX_PHASES were planned. */
  morePhases: number;
  /** Where the workflow comes from: an inline script, a saved or built-in name, a file. */
  source: 'script' | 'name' | 'scriptPath' | 'unknown';
  /** The inline script (shown in full on the card before any decision). */
  script: string | null;
  /** `scriptPath`, when the call runs a file. */
  scriptPath: string | null;
  /** `resumeFromRunId`: a relaunch of an earlier run of this chat. */
  resumeFromRunId: string | null;
}

type Obj = Record<string, Value>;
const obj = (v: Value | undefined): Obj | null =>
  v !== null && v !== undefined && typeof v === 'object' && !Array.isArray(v) ? v : null;
const str = (v: Value | undefined): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v.trim() : null;

const clip = (s: string): string => {
  const one = s.replace(/\s+/gu, ' ').trim();
  return one.length > MAX_TEXT ? `${one.slice(0, MAX_TEXT - 1)}…` : one;
};

/** A JS string literal starting at `at` ('…', "…" or `…` without `${`), or null. */
function stringAt(src: string, at: number): { value: string; end: number } | null {
  const quote = src[at];
  if (quote !== "'" && quote !== '"' && quote !== '`') return null;
  let out = '';
  for (let i = at + 1; i < src.length; i++) {
    const c = src[i] as string;
    if (c === '\\') {
      const next = src[i + 1];
      if (next === undefined) return null;
      out += next === 'n' ? '\n' : next === 't' ? '\t' : next;
      i++;
    } else if (c === quote) return { value: out, end: i + 1 };
    else if (quote === '`' && c === '$' && src[i + 1] === '{') return null;
    else if (c === '\n' && quote !== '`') return null;
    else out += c;
  }
  return null;
}

/** Skips spaces and comments from `at`. */
function skip(src: string, at: number): number {
  let i = at;
  for (;;) {
    while (i < src.length && /\s/u.test(src[i] as string)) i++;
    if (src.startsWith('//', i)) {
      const nl = src.indexOf('\n', i);
      i = nl < 0 ? src.length : nl + 1;
    } else if (src.startsWith('/*', i)) {
      const close = src.indexOf('*/', i + 2);
      i = close < 0 ? src.length : close + 2;
    } else return i;
  }
}

/** The index after the bracket that closes the one at `at` (strings skipped), or -1. */
function closing(src: string, at: number): number {
  const open = src[at];
  const shut = open === '{' ? '}' : open === '[' ? ']' : null;
  if (!shut) return -1;
  let depth = 0;
  for (let i = at; i < src.length; i++) {
    const c = src[i];
    if (c === "'" || c === '"' || c === '`') {
      const s = stringAt(src, i);
      if (!s) return -1;
      i = s.end - 1;
    } else if (c === '/' && (src[i + 1] === '/' || src[i + 1] === '*')) i = skip(src, i) - 1;
    else if (c === '{' || c === '[') depth++;
    else if (c === '}' || c === ']') {
      depth--;
      if (depth === 0) return c === shut ? i + 1 : -1;
    }
  }
  return -1;
}

/**
 * The top-level properties of an object literal (`{ … }` at `at`): each key with the source
 * span of its value. Keys may be bare or quoted; anything else ends the reading.
 */
function properties(src: string, at: number): Map<string, [number, number]> {
  const out = new Map<string, [number, number]>();
  const end = closing(src, at);
  if (end < 0) return out;
  let i = at + 1;
  while (i < end - 1) {
    i = skip(src, i);
    if (i >= end - 1) break;
    let key: string;
    const quoted = stringAt(src, i);
    if (quoted) {
      key = quoted.value;
      i = quoted.end;
    } else {
      const m = /^[A-Za-z_$][\w$]*/u.exec(src.slice(i, i + 64));
      if (!m) break;
      key = m[0];
      i += key.length;
    }
    i = skip(src, i);
    if (src[i] !== ':') break;
    i = skip(src, i + 1);
    const start = i;
    // The value runs to the next comma at this level (brackets and strings skipped).
    while (i < end - 1 && src[i] !== ',') {
      const c = src[i];
      if (c === '{' || c === '[') {
        const close = closing(src, i);
        if (close < 0) return out;
        i = close;
      } else if (c === "'" || c === '"' || c === '`') {
        const s = stringAt(src, i);
        if (!s) return out;
        i = s.end;
      } else i++;
    }
    out.set(key, [start, i]);
    i++;
  }
  return out;
}

/** The literal `export const meta = { … }` at the top of a script: where its `{` is. */
function metaStart(script: string): number {
  const m = /^\s*(?:\/\/[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)*export\s+const\s+meta\s*=\s*\{/u.exec(script);
  return m ? m[0].length - 1 : -1;
}

interface PlannedPhase {
  title: string;
  detail: string | null;
}

/** A phase entry: a string, or an object with a `title` (or `name`) string and maybe a `detail`. */
function phaseOf(src: string, at: number): PlannedPhase | null {
  const s = stringAt(src, at);
  if (s) return s.value.trim() ? { title: s.value.trim(), detail: null } : null;
  if (src[at] !== '{') return null;
  const props = properties(src, at);
  const read = (key: string): string | null => {
    const span = props.get(key);
    const v = span ? stringAt(src, span[0]) : null;
    return v && v.value.trim() ? v.value.trim() : null;
  };
  const title = read('title') ?? read('name');
  return title ? { title, detail: read('detail') } : null;
}

/** The entries of an array literal at `at` read as phases; null when it is no plain list. */
function phasesAt(src: string, at: number): PlannedPhase[] | null {
  if (src[at] !== '[') return null;
  const end = closing(src, at);
  if (end < 0) return null;
  const out: PlannedPhase[] = [];
  let i = at + 1;
  while (i < end - 1) {
    i = skip(src, i);
    if (i >= end - 1) break;
    const phase = phaseOf(src, i);
    if (phase === null) return null;
    out.push({ title: clip(phase.title), detail: phase.detail === null ? null : clip(phase.detail) });
    // To the comma after this entry.
    const c = src[i];
    if (c === '{') i = closing(src, i);
    else i = (stringAt(src, i)?.end ?? end) as number;
    i = skip(src, i);
    if (src[i] === ',') i++;
    else if (i < end - 1) return null;
  }
  return out;
}

/** What a Workflow call's input plans (never more than the input says). */
export function workflowPlan(input: Value | undefined): WorkflowPlan {
  const f = obj(input) ?? {};
  const script = typeof f.script === 'string' && f.script.trim() !== '' ? f.script : null;
  const scriptPath = str(f.scriptPath);
  const callName = str(f.name);
  const plan: WorkflowPlan = {
    name: '',
    description: null,
    phases: null,
    details: null,
    morePhases: 0,
    // `scriptPath` takes precedence over `script` and `name` (WorkflowInput).
    source: scriptPath ? 'scriptPath' : script ? 'script' : callName ? 'name' : 'unknown',
    script,
    scriptPath,
    resumeFromRunId: str(f.resumeFromRunId),
  };
  if (script && !scriptPath) {
    const at = metaStart(script);
    if (at >= 0) {
      const props = properties(script, at);
      const read = (key: string): string | null => {
        const span = props.get(key);
        const s = span ? stringAt(script, span[0]) : null;
        return s && s.value.trim() ? clip(s.value) : null;
      };
      plan.name = read('name') ?? '';
      plan.description = read('description');
      const span = props.get('phases');
      const phases = span ? phasesAt(script, span[0]) : null;
      if (phases && phases.length > 0) {
        const kept = phases.slice(0, MAX_PHASES);
        plan.phases = kept.map((p) => p.title);
        plan.details = kept.map((p) => p.detail);
        plan.morePhases = Math.max(0, phases.length - MAX_PHASES);
      }
    }
  }
  if (!plan.name) plan.name = callName ?? (scriptPath ? baseName(scriptPath) : '');
  return plan;
}

function baseName(path: string): string {
  const parts = path.replace(/\\/gu, '/').split('/').filter(Boolean);
  return (parts.at(-1) ?? path).replace(/\.(m?js|ts)$/iu, '');
}
