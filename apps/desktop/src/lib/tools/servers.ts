// An MCP server in Add (docs/design/redesign/context-tools.md 2.8): its form, what a paste fills in,
// what Edit knows of a server, and the words of a plan. Nothing here calls anything.

import type { MessageKey } from '$lib/i18n/index.svelte';
import type {
  McpBlock,
  McpField,
  McpServerDef,
  McpTransport,
  RegistryEntry,
  RegistryInput,
  RegistryOption,
  ServerDraft,
} from './port';

/** One environment variable or header in the form. */
export interface FieldRow {
  id: number;
  name: string;
  value: string;
  /** Shown as dots until its eye is pressed. */
  masked: boolean;
  /** Edit could not read it back: it is typed again. */
  again: boolean;
}

/** A server described in the form. */
export interface ServerForm {
  /** `command`: a program on this computer; `address`: a remote server. */
  runs: 'command' | 'address';
  command: string;
  /** One argument per row. */
  args: string[];
  env: FieldRow[];
  transport: McpTransport;
  url: string;
  headers: FieldRow[];
  /** Edit: what is typed again (its value was never read). */
  again: { command: boolean; args: boolean; url: boolean };
}

let rows = 0;

export function fieldRow(name = '', value = '', again = false): FieldRow {
  rows += 1;
  return { id: rows, name, value, masked: true, again };
}

export function emptyForm(): ServerForm {
  return {
    runs: 'command',
    command: '',
    args: [''],
    env: [],
    transport: 'http',
    url: '',
    headers: [],
    again: { command: false, args: false, url: false },
  };
}

const fields = (list: readonly FieldRow[]): McpField[] =>
  list
    .filter((r) => r.name.trim() !== '')
    .map((r) => ({ name: r.name.trim(), value: r.value, secret: true }));

/** The server the form describes (the core checks it). */
export function serverOf(form: ServerForm): McpServerDef {
  if (form.runs === 'command')
    return {
      kind: 'local',
      command: form.command.trim(),
      args: form.args
        .map((a) => a.trim())
        .filter((a) => a !== '')
        .map((value) => ({ value, secret: false })),
      env: fields(form.env),
    };
  return {
    kind: 'remote',
    transport: form.transport,
    url: form.url.trim(),
    headers: fields(form.headers),
    oauth: null,
  };
}

/** The form with every typed value gone. */
export function wiped(form: ServerForm): ServerForm {
  const clear = (list: FieldRow[]) => list.map((r) => ({ ...r, value: '' }));
  return { ...form, env: clear(form.env), headers: clear(form.headers) };
}

/** A name for a server from what was pasted. */
function nameFrom(text: string): string {
  const base = text
    .replace(/^@[^/]+\//u, '')
    .replace(/@[^@]*$/u, '')
    .replace(/[\\/:]+$/u, '')
    .split(/[\\/]/u)
    .pop()
    ?.replace(/\.(exe|cmd|bat|js|mjs|py|ps1)$/iu, '')
    .replace(/^(mcp-server-|server-)/u, '')
    .replace(/(-mcp|-server|-mcp-server)$/u, '');
  const name = (base ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/gu, '-')
    .replace(/^-+|-+$/gu, '');
  return name.slice(0, 40);
}

/** Words of a command line as a shell splits them, quotes kept together. */
export function splitCommand(line: string): string[] {
  const out: string[] = [];
  let word = '';
  let quote: '"' | "'" | null = null;
  let open = false;
  for (const ch of line.trim()) {
    if (quote) {
      if (ch === quote) quote = null;
      else word += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      open = true;
    } else if (/\s/u.test(ch)) {
      if (word !== '' || open) out.push(word);
      word = '';
      open = false;
    } else word += ch;
  }
  if (word !== '' || open) out.push(word);
  return out;
}

const LAUNCHERS = [
  'npx',
  'uvx',
  'bunx',
  'pnpm',
  'docker',
  'node',
  'python',
  'python3',
  'py',
  'deno',
  'bun',
  'pwsh',
  'powershell',
  'cmd',
  'uv',
  'pipx',
];

/** What a paste is: an address, a JSON definition, a command; null: search words. */
export type Pasted = { name: string; form: ServerForm };

function fromDefinition(name: string, def: Record<string, unknown>): Pasted | null {
  const form = emptyForm();
  const text = (v: unknown) => (typeof v === 'string' ? v : '');
  const pairs = (v: unknown): FieldRow[] =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.entries(v as Record<string, unknown>).map(([k, value]) => fieldRow(k, text(value)))
      : [];
  const url = text(def.url);
  if (url !== '' || def.type === 'http' || def.type === 'sse') {
    form.runs = 'address';
    form.url = url;
    form.transport = def.type === 'sse' ? 'sse' : 'http';
    form.headers = pairs(def.headers);
    return { name: name || nameFrom(url), form };
  }
  const command = text(def.command);
  if (command === '') return null;
  form.command = command;
  const args = Array.isArray(def.args) ? def.args.map(text) : [];
  form.args = args.length > 0 ? args : [''];
  form.env = pairs(def.env);
  return { name: name || nameFrom(args.find((a) => !a.startsWith('-')) ?? command), form };
}

/** The word of an address's host before its last dot (`mcp.linear.app` gives `linear`). */
function hostWord(url: string): string {
  try {
    return new URL(url).hostname.split('.').slice(-2, -1)[0] ?? '';
  } catch {
    return '';
  }
}

/** Fills the form from a paste: an `http(s)://` address, JSON (one server, or `mcpServers`), or a
 * command line (also `claude mcp add <name> -- <command>`); null when it reads as search words. */
export function parsePaste(raw: string): Pasted | null {
  const text = raw.trim();
  if (text === '') return null;
  if (/^https?:\/\//iu.test(text) && !/\s/u.test(text)) {
    const form = emptyForm();
    form.runs = 'address';
    form.url = text;
    form.transport = /\/sse\/?$/iu.test(text) ? 'sse' : 'http';
    return { name: nameFrom(hostWord(text)), form };
  }
  if (text.startsWith('{')) {
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      return null;
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const obj = value as Record<string, unknown>;
    const servers =
      obj.mcpServers && typeof obj.mcpServers === 'object'
        ? (obj.mcpServers as Record<string, unknown>)
        : null;
    if (servers) {
      const [first] = Object.entries(servers);
      return first && first[1] && typeof first[1] === 'object'
        ? fromDefinition(first[0], first[1] as Record<string, unknown>)
        : null;
    }
    if ('command' in obj || 'url' in obj || 'type' in obj) return fromDefinition('', obj);
    const [only] = Object.entries(obj);
    return only && only[1] && typeof only[1] === 'object'
      ? fromDefinition(only[0], only[1] as Record<string, unknown>)
      : null;
  }
  let words = splitCommand(text);
  let name = '';
  if (words[0] === 'claude' && words[1] === 'mcp' && words[2] === 'add') {
    const dash = words.indexOf('--');
    const head = dash < 0 ? words.slice(3) : words.slice(3, dash);
    name = head.find((w, i) => !w.startsWith('-') && !head[i - 1]?.startsWith('-')) ?? '';
    words = dash < 0 ? [] : words.slice(dash + 1);
  }
  const [command, ...args] = words;
  if (!command) return null;
  const program = command.toLowerCase().replace(/\.exe$/u, '');
  const looks =
    LAUNCHERS.includes(program) || /[\\/]/u.test(command) || /\.(exe|cmd|bat|js|mjs|py|ps1)$/iu.test(command);
  if (!looks && name === '') return null;
  const form = emptyForm();
  form.command = command;
  form.args = args.length > 0 ? args : [''];
  return { name: name || nameFrom(args.find((a) => !a.startsWith('-')) ?? command), form };
}

/** The form Edit opens with: what the core knows, the rest marked "Type it again". */
export function formOf(draft: ServerDraft): ServerForm {
  const form = emptyForm();
  const remote = draft.transport === 'http' || draft.transport === 'sse' || draft.origin !== null;
  if (remote) {
    form.runs = 'address';
    form.transport = draft.transport === 'sse' ? 'sse' : 'http';
    form.url = draft.origin ?? '';
    form.again.url = true;
    form.headers = draft.headerNames.map((n) => fieldRow(n, '', true));
    return form;
  }
  form.command = draft.program ?? '';
  form.again.command = draft.program === null;
  if (draft.args) form.args = draft.args.length > 0 ? [...draft.args] : [''];
  else form.again.args = draft.argCount > 0;
  form.env = draft.envNames.map((n) => fieldRow(n, '', true));
  return form;
}

/** The first way to install a registry entry, or null when none is possible here. */
export function firstOption(entry: RegistryEntry): RegistryOption | null {
  return entry.options.find((o) => o.installable) ?? null;
}

/** The starting values of an option's inputs (never of a secret). */
export function startingInputs(option: RegistryOption | null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of option?.inputs ?? []) if (i.default !== null && !i.secret) out[i.id] = i.default;
  return out;
}

/** The inputs a request carries: only what the option asks for. */
export function inputsFor(
  option: RegistryOption | null,
  typed: Readonly<Record<string, string>>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of option?.inputs ?? []) {
    const v = typed[i.id];
    if (v !== undefined) out[i.id] = v;
  }
  return out;
}

/** Required inputs that are still empty. */
export function missingInputs(
  option: RegistryOption | null,
  typed: Readonly<Record<string, string>>,
): RegistryInput[] {
  return (option?.inputs ?? []).filter((i) => i.required && !(typed[i.id] ?? (i.secret ? null : i.default)));
}

const NOTE: Readonly<Record<string, MessageKey>> = {
  downloads: 'tools.note.downloads',
  unpinned: 'tools.note.unpinned',
  secretInArgs: 'tools.note.secretInArgs',
  mounts: 'tools.note.mounts',
  plainHttp: 'tools.note.plainHttp',
  sse: 'tools.note.sse',
  oauthClient: 'tools.note.oauthClient',
  trustAgain: 'tools.note.trustAgain',
  managedName: 'tools.note.managedName',
};

/** A plan's warning in words, or null for one the UI does not know. */
export function noteKey(note: string): MessageKey | null {
  return NOTE[note] ?? null;
}

const BLOCK: Readonly<Record<string, MessageKey>> = {
  exclusive: 'tools.blocked.exclusive',
  pluginsOnly: 'tools.blocked.pluginsOnly',
  denied: 'tools.blocked.denied',
  notAllowed: 'tools.blocked.notAllowed',
  managed: 'tools.blocked.managed',
};

/** Why a policy blocks a server. */
export function blockKey(block: McpBlock): MessageKey {
  if (!block.organization) return 'tools.blocked.own';
  return BLOCK[block.code] ?? 'tools.blocked.notAllowed';
}

const STATE: Readonly<Record<string, MessageKey>> = {
  notSaved: 'tools.state.notSaved',
  unconfirmed: 'tools.state.unconfirmed',
  exists: 'tools.state.exists',
  blocked: 'tools.state.blocked',
  reserved: 'tools.state.reserved',
  signOutFailed: 'tools.state.signOutFailed',
  notFound: 'tools.state.notFound',
};

/** What a failed add or removal means, when the core recognized it. */
export function stateKey(state: string): MessageKey | null {
  return STATE[state] ?? null;
}

const REASON: Readonly<Record<string, MessageKey>> = {
  kind: 'tools.reason.kind',
  unpinned: 'tools.reason.unpinned',
  badPackage: 'tools.reason.badPackage',
  badUrl: 'tools.reason.badUrl',
  badEntry: 'tools.reason.badEntry',
  otherRegistry: 'tools.reason.otherRegistry',
  runtime: 'tools.reason.runtime',
  runtimeOptions: 'tools.reason.runtimeOptions',
  localHttp: 'tools.reason.localHttp',
  secretInUrl: 'tools.reason.secretInUrl',
  tooMany: 'tools.reason.tooMany',
  deleted: 'tools.reason.deleted',
};

/** Why a registry entry cannot be added here. */
export function reasonKey(reason: string | null): MessageKey {
  return (reason && REASON[reason]) || 'tools.reason.badEntry';
}
