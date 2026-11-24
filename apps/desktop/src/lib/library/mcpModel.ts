// What the MCP part of the library shows, as plain functions (W4-07; docs/design/extensions.md
// "MCP servers and registries"): the forms, which actions a server row has, name clashes and the
// words for the runtime's codes. Nothing here calls anything.

import type { McpServerView } from '$lib/chat/events/extensions';
import { isConnector } from '$lib/extensions/model';
import type { MessageKey } from '$lib/i18n/index.svelte';
import type { ProjectId } from '$lib/runtime/types';
import type {
  McpBlock,
  McpField,
  McpPlan,
  McpServerDef,
  McpTransport,
  RegistryEntry,
  RegistryInput,
  RegistryOption,
} from './mcpPort';
import type { LibraryScope } from './port';

/** One environment variable or header in a form. */
export interface FieldRow {
  id: number;
  name: string;
  value: string;
  /** Masked while it is typed; the runtime also masks what looks like a secret. */
  secret: boolean;
}

/** The form of a server described by hand. */
export interface ManualForm {
  kind: 'local' | 'remote';
  command: string;
  /** One argument per line. */
  args: string;
  env: FieldRow[];
  transport: McpTransport;
  url: string;
  headers: FieldRow[];
  clientId: string;
  callbackPort: string;
  clientSecret: string;
}

export function emptyForm(): ManualForm {
  return {
    kind: 'local',
    command: '',
    args: '',
    env: [],
    transport: 'http',
    url: '',
    headers: [],
    clientId: '',
    callbackPort: '',
    clientSecret: '',
  };
}

const fields = (rows: readonly FieldRow[]): McpField[] =>
  rows
    .filter((r) => r.name.trim() !== '')
    .map((r) => ({ name: r.name.trim(), value: r.value, secret: r.secret }));

/** The server a form describes (the runtime checks it). */
export function manualServer(form: ManualForm): McpServerDef {
  if (form.kind === 'local')
    return {
      kind: 'local',
      command: form.command.trim(),
      args: form.args
        .split(/\r?\n/u)
        .map((a) => a.trim())
        .filter((a) => a !== '')
        .map((value) => ({ value, secret: false })),
      env: fields(form.env),
    };
  const port = Number.parseInt(form.callbackPort, 10);
  const oauth = {
    clientId: form.clientId.trim() || null,
    callbackPort: Number.isInteger(port) && port > 0 && port < 65_536 ? port : null,
    clientSecret: form.clientSecret || null,
  };
  return {
    kind: 'remote',
    transport: form.transport,
    url: form.url.trim(),
    headers: fields(form.headers),
    oauth: oauth.clientId || oauth.callbackPort || oauth.clientSecret ? oauth : null,
  };
}

/** A form with every typed value gone. */
export function wiped(form: ManualForm): ManualForm {
  const clear = (rows: FieldRow[]) => rows.map((r) => ({ ...r, value: '' }));
  return { ...form, env: clear(form.env), headers: clear(form.headers), clientSecret: '' };
}

/** The first way to install an entry, or null when none is possible here. */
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

/** A server the library knows of: from a chat, the probe, or added here. */
export interface KnownServer {
  name: string;
  scope: LibraryScope;
  /** The project of a local or project server. */
  projectId: ProjectId | null;
}

/** Where a name is already used, other than exactly there (the CLI refuses that itself). */
export function clashes(
  name: string,
  scope: LibraryScope,
  projectId: ProjectId | null,
  known: readonly KnownServer[],
  plan: Pick<McpPlan, 'clashes'> | null,
): LibraryScope[] {
  const out = new Set<LibraryScope>();
  for (const k of known) {
    if (k.name !== name) continue;
    if (k.scope !== 'user' && projectId !== null && k.projectId !== null && k.projectId !== projectId)
      continue;
    out.add(k.scope);
  }
  for (const c of plan?.clashes ?? []) if (c === 'project') out.add('project');
  // The same scope is the CLI's to refuse; the other scopes shadow each other.
  if (out.size === 1 && out.has(scope)) return [scope];
  return [...out];
}

const CHANGE_SCOPES = ['user', 'project', 'local'] as const;

/** The scope a server's configuration is in, when it is the user's or the project's own. */
export function ownScope(
  s: Pick<McpServerView, 'scope' | 'source' | 'transport' | 'name'>,
): LibraryScope | null {
  if (isConnector(s) || s.name.startsWith('plugin:')) return null;
  const source = s.source ?? s.scope;
  if (!CHANGE_SCOPES.some((c) => c === source)) return null;
  const scope = s.scope ?? s.source;
  return CHANGE_SCOPES.find((c) => c === scope) ?? null;
}

/** A remote server (an OAuth sign-in can exist). */
export function isRemote(s: Pick<McpServerView, 'transport'>): boolean {
  return s.transport === 'http' || s.transport === 'sse';
}

/** What a server row offers: Sign in (only when it asks for one) and Remove. */
export function serverActions(s: McpServerView): {
  signIn: boolean;
  remove: boolean;
  scope: LibraryScope | null;
} {
  const scope = ownScope(s);
  return {
    scope,
    signIn: scope !== null && isRemote(s) && s.status === 'needs-auth',
    remove: scope !== null,
  };
}

const REASON: Readonly<Record<string, MessageKey>> = {
  kind: 'mcp.reason.kind',
  unpinned: 'mcp.reason.unpinned',
  badPackage: 'mcp.reason.badPackage',
  badUrl: 'mcp.reason.badUrl',
  badEntry: 'mcp.reason.badEntry',
  otherRegistry: 'mcp.reason.otherRegistry',
  runtime: 'mcp.reason.runtime',
  runtimeOptions: 'mcp.reason.runtimeOptions',
  localHttp: 'mcp.reason.localHttp',
  secretInUrl: 'mcp.reason.secretInUrl',
  tooMany: 'mcp.reason.tooMany',
  deleted: 'mcp.reason.deleted',
};

/** Why an option cannot be installed here. */
export function reasonKey(reason: string | null): MessageKey {
  return (reason && REASON[reason]) || 'mcp.reason.badEntry';
}

const KIND: Readonly<Record<string, MessageKey>> = {
  npm: 'mcp.kind.npm',
  pypi: 'mcp.kind.pypi',
  oci: 'mcp.kind.oci',
  http: 'mcp.kind.http',
  sse: 'mcp.kind.sse',
};

/** A way to install, in words; an unknown one shows as the registry names it (null here). */
export function kindKey(kind: string): MessageKey | null {
  return KIND[kind] ?? null;
}

const NOTE: Readonly<Record<string, MessageKey>> = {
  downloads: 'mcp.note.downloads',
  unpinned: 'mcp.note.unpinned',
  secretInArgs: 'mcp.note.secretInArgs',
  mounts: 'mcp.note.mounts',
  plainHttp: 'mcp.note.plainHttp',
  sse: 'mcp.note.sse',
  oauthClient: 'mcp.note.oauthClient',
  trustAgain: 'mcp.note.trustAgain',
  managedName: 'mcp.note.managedName',
};

export function noteKey(note: string): MessageKey | null {
  return NOTE[note] ?? null;
}

const BLOCK: Readonly<Record<string, readonly [MessageKey, MessageKey]>> = {
  exclusive: ['mcp.blocked.exclusive', 'mcp.blocked.exclusive'],
  pluginsOnly: ['mcp.blocked.pluginsOnly', 'mcp.blocked.pluginsOnly'],
  denied: ['mcp.blocked.denied', 'mcp.blocked.deniedOwn'],
  notAllowed: ['mcp.blocked.notAllowed', 'mcp.blocked.notAllowedOwn'],
  managed: ['mcp.blocked.managed', 'mcp.blocked.managed'],
};

/** Why a policy blocks a server: the organization's, or the user's own settings. */
export function blockKey(block: McpBlock): MessageKey {
  const keys = BLOCK[block.code] ?? ['mcp.blocked.notAllowed', 'mcp.blocked.notAllowedOwn'];
  return block.organization ? keys[0] : keys[1];
}

const STATE: Readonly<Record<string, MessageKey>> = {
  notSaved: 'mcp.state.notSaved',
  unconfirmed: 'mcp.state.unconfirmed',
  exists: 'mcp.state.exists',
  blocked: 'mcp.state.blocked',
  reserved: 'mcp.state.reserved',
  signOutFailed: 'mcp.state.signOutFailed',
  notFound: 'mcp.state.notFound',
};

/** What a failed run means, when the runtime recognized it. */
export function stateKey(state: string): MessageKey | null {
  return STATE[state] ?? null;
}

const ERROR: Readonly<Record<string, MessageKey>> = {
  trustRequired: 'library.trustRequired',
  needsProject: 'mcp.error.needsProject',
  entryExpired: 'mcp.error.entryExpired',
  registryOff: 'mcp.error.registryOff',
  registryUrl: 'mcp.error.registryUrl',
  bannedHost: 'mcp.error.bannedHost',
  registryExists: 'mcp.error.registryExists',
  registryShape: 'mcp.error.registryShape',
  timeout: 'mcp.error.timeout',
  tooLarge: 'mcp.error.tooLarge',
  network: 'mcp.error.network',
  planNotShown: 'mcp.error.planNotShown',
  mcpSignInRunning: 'mcp.error.signInRunning',
  signInRunning: 'mcp.error.signInRunning',
};

/** The runtime's message as a sentence. */
export function sentence(message: string): string {
  return message.charAt(0).toUpperCase() + message.slice(1);
}

/** A refusal in the app's own words, or null (its message is shown). */
export function errorKey(code: string | null | undefined): MessageKey | null {
  return (code && ERROR[code]) || null;
}
