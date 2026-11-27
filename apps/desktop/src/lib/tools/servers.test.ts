// What a paste fills in, what an Edit knows of a server, and the words of Settings, Tools' rows
// (docs/design/redesign/context-tools.md 2.7, 2.8).

import { describe, expect, it } from 'vitest';
import { en } from '$lib/i18n/en';
import type { MessageKey, Params } from '$lib/i18n/index.svelte';
import {
  accountSettingsUrl,
  cliScope,
  grouped,
  hookTip,
  lockWhy,
  menuName,
  removalScope,
  rowName,
  scopeText,
  twins,
} from './model';
import type { ToolRow } from './port';
import {
  emptyForm,
  fieldRow,
  formOf,
  parsePaste,
  searchWords,
  serverOf,
  splitCommand,
  wiped,
} from './servers';

const t = (key: MessageKey, params?: Params) =>
  en[key].replace(/\{(\w+)\}/gu, (_, name: string) => String(params?.[name] ?? ''));

const row = (over: Partial<ToolRow>): ToolRow => ({
  id: 'server:x',
  group: 'server',
  name: 'x',
  scope: { kind: 'user', projectId: null, label: '' },
  on: true,
  switchable: true,
  locked: null,
  menu: ['edit', 'remove'],
  needsSignIn: false,
  server: 'account',
  pluginId: null,
  hook: null,
  parked: false,
  place: null,
  etag: '1',
  ...over,
});
const atlas = { kind: 'local' as const, projectId: 'atlas', label: 'atlas' };

describe('a paste in the field of an MCP server', () => {
  it('fills the form from an address, by its host', () => {
    const pasted = parsePaste('https://mcp.linear.app/sse');
    expect(pasted?.name).toBe('linear');
    expect(pasted?.form).toMatchObject({
      runs: 'address',
      url: 'https://mcp.linear.app/sse',
      transport: 'sse',
    });
    expect(parsePaste('https://mcp.example.invalid/mcp')?.form.transport).toBe('http');
  });

  it('fills it from a command, with its arguments one per row and a name from its package', () => {
    const pasted = parsePaste('npx -y @example/tracker-mcp@2.0.1');
    expect(pasted?.name).toBe('tracker');
    expect(pasted?.form).toMatchObject({
      runs: 'command',
      command: 'npx',
      args: ['-y', '@example/tracker-mcp@2.0.1'],
    });
    expect(parsePaste('C:\\tools\\files.exe --root "C:\\My files"')?.form.args).toEqual([
      '--root',
      'C:\\My files',
    ]);
  });

  it('takes the name and the command of `claude mcp add`', () => {
    const pasted = parsePaste('claude mcp add --scope user notes -- uvx notes-server --read-only');
    expect(pasted?.name).toBe('notes');
    expect(pasted?.form).toMatchObject({ command: 'uvx', args: ['notes-server', '--read-only'] });
  });

  it('fills it from JSON: one server, a named one, or the first of `mcpServers`', () => {
    const bare = parsePaste('{"command":"node","args":["server.js"],"env":{"API_KEY":"k"}}');
    expect(bare?.form.command).toBe('node');
    expect(bare?.form.env.map((r) => [r.name, r.value, r.masked])).toEqual([['API_KEY', 'k', true]]);
    expect(parsePaste('{"docs":{"type":"http","url":"https://docs.example.invalid/mcp"}}')).toMatchObject({
      name: 'docs',
      form: { runs: 'address', url: 'https://docs.example.invalid/mcp' },
    });
    expect(parsePaste('{"mcpServers":{"files":{"command":"npx","args":["-y","files"]}}}')?.name).toBe(
      'files',
    );
  });

  it('leaves search words, and JSON that is no server, to the search', () => {
    expect(parsePaste('weather')).toBeNull();
    expect(parsePaste('issue tracker')).toBeNull();
    expect(parsePaste('{"not json')).toBeNull();
    expect(parsePaste('{"a":1}')).toBeNull();
    expect(parsePaste('   ')).toBeNull();
  });

  it('splits a command line as a shell does', () => {
    expect(splitCommand(`run "a b" 'c d' "" e`)).toEqual(['run', 'a b', 'c d', '', 'e']);
  });

  it('puts the variables set before a command into its variables, masked', () => {
    // Made at run time, so the secret scan of the sources sees no token.
    const token = ['ghp', 'X'.repeat(36)].join('_');
    for (const line of [
      `GITHUB_TOKEN=${token} npx -y @example/server-github`,
      `set GITHUB_TOKEN=${token} && npx -y @example/server-github`,
    ]) {
      const pasted = parsePaste(line);
      expect(pasted?.form.command).toBe('npx');
      expect(pasted?.form.args).toEqual(['-y', '@example/server-github']);
      expect(pasted?.form.env.map((r) => [r.name, r.value, r.masked])).toEqual([
        ['GITHUB_TOKEN', token, true],
      ]);
      expect(parsePaste(line, true)?.form.command).toBe('npx');
    }
  });

  it('reads a typed program with plain words as search words, and a path, flag or package as a command', () => {
    for (const words of ['py', 'python', 'python tools', 'docker', 'node', 'uv', 'github/mcp', 'https:/']) {
      expect(parsePaste(words, true), words).toBeNull();
    }
    for (const words of ['github/mcp', 'http://', 'https://']) expect(parsePaste(words), words).toBeNull();
    expect(parsePaste('npx -y @example/tracker-mcp', true)?.form.command).toBe('npx');
    expect(parsePaste('node server.js', true)?.form.args).toEqual(['server.js']);
    expect(parsePaste('C:\\tools\\files.exe', true)?.form.command).toBe('C:\\tools\\files.exe');
    expect(parsePaste('files.exe', true)?.form.command).toBe('files.exe');
    expect(parsePaste('https://mcp.linear.app/sse', true)?.form.runs).toBe('address');
    // A paste of a program's name is the command it names.
    expect(parsePaste('uvx mcp-server-fetch')?.form.command).toBe('uvx');
  });

  it('sends only search words to a registry: no command line, address or key', () => {
    for (const words of ['weather', 'issue tracker', 'github/mcp', 'python tools', 'linear.app']) {
      expect(searchWords(words), words).toBe(true);
    }
    const key = ['sk', 'ant', 'A'.repeat(30)].join('-');
    for (const words of [
      'TOKEN=abc npx',
      'npx -y server',
      '{"a":1}',
      'https://mcp.example.invalid',
      'http:/',
      key,
      'tracker 9f8e7d6c5b4a39281706f5e4',
      'a | b',
      '   ',
    ]) {
      expect(searchWords(words), words).toBe(false);
    }
  });
});

describe('the form of a server', () => {
  it('hands over what it holds, every value as a secret, and empty rows left out', () => {
    const form = emptyForm();
    form.command = ' npx ';
    form.args = ['-y', ' pkg ', ''];
    form.env = [fieldRow('TOKEN', 'v'), fieldRow(' ', 'x')];
    expect(serverOf(form)).toEqual({
      kind: 'local',
      command: 'npx',
      args: [
        { value: '-y', secret: false },
        { value: 'pkg', secret: false },
      ],
      env: [{ name: 'TOKEN', value: 'v', secret: true }],
    });
    expect(wiped(form).env.map((r) => r.value)).toEqual(['', '']);
  });

  it('of an Edit: what the core knows, and the rest marked to be typed again', () => {
    const local = formOf({
      name: 'db',
      transport: 'stdio',
      program: 'npx',
      args: null,
      argCount: 3,
      origin: null,
      envNames: ['DATABASE_URL'],
      headerNames: [],
    });
    expect(local).toMatchObject({
      runs: 'command',
      command: 'npx',
      args: [''],
      again: { command: false, args: true },
    });
    expect(local.env.map((r) => [r.name, r.value, r.again])).toEqual([['DATABASE_URL', '', true]]);
    const remote = formOf({
      name: 'docs',
      transport: 'http',
      program: null,
      args: null,
      argCount: 0,
      origin: 'https://docs.example.invalid',
      envNames: [],
      headerNames: ['Authorization'],
    });
    expect(remote).toMatchObject({
      runs: 'address',
      url: 'https://docs.example.invalid',
      again: { url: true },
    });
    expect(remote.headers.map((r) => r.again)).toEqual([true]);
  });
});

describe('the words of a row', () => {
  it('says whose it is, and what a removal takes it from', () => {
    expect(scopeText(row({}), t)).toBe('All projects');
    expect(scopeText(row({ scope: atlas }), t)).toBe('atlas');
    expect(scopeText(row({ scope: { kind: 'managed', projectId: null, label: '' } }), t)).toBe(
      en['tools.scope.organization'],
    );
    expect(removalScope(row({}), t)).toBe(en['tools.scope.allLower']);
    expect(removalScope(row({ scope: atlas }), t)).toBe('atlas');
    const shared = row({ scope: { kind: 'project', projectId: 'atlas', label: 'atlas' }, server: 'shared' });
    expect(removalScope(shared, t)).toBe(t('tools.scope.shared', { project: 'atlas' }));
  });

  it('gives the CLI the scope of the file the row is in', () => {
    expect(cliScope(row({}))).toBe('user');
    expect(cliScope(row({ scope: atlas }))).toBe('local');
    expect(
      cliScope(row({ scope: { kind: 'project', projectId: 'atlas', label: 'atlas' }, server: 'shared' })),
    ).toBe('project');
    expect(
      cliScope(row({ group: 'plugin', scope: { kind: 'project', projectId: 'atlas', label: 'atlas' } })),
    ).toBe('project');
  });

  it('names a hook by its script, else its kind; its tooltip has event, matcher and name', () => {
    const hook = row({
      group: 'hook',
      name: 'format.ps1',
      hook: { event: 'PostToolUse', matcher: 'Write|Edit', kind: 'command', editable: true },
    });
    expect(rowName(hook, t)).toBe('format.ps1');
    expect(hookTip(hook, t)).toBe('PostToolUse\nWrite|Edit\nformat.ps1');
    const prompt = row({
      group: 'hook',
      name: '',
      hook: { event: 'Stop', matcher: null, kind: 'prompt', editable: false },
    });
    expect(rowName(prompt, t)).toBe(en['tools.hook.prompt']);
  });

  it('names its menu button by what the menu holds', () => {
    expect(menuName(['edit', 'remove'], 'pdf', t)).toBe('Edit, remove pdf');
    expect(menuName(['options', 'update', 'remove'], 'issue-kit', t)).toBe(
      'Options, update, remove issue-kit',
    );
    expect(menuName(['signIn', 'edit', 'remove'], 'docs', t)).toBe('Sign in, edit, remove docs');
    expect(menuName(['accountSettings'], 'brand', t)).toBe('Open account settings: brand');
  });

  it("says why the organization's switch does not move", () => {
    expect(lockWhy(row({ locked: 'managed' }), t)).toBe(en['tools.locked']);
    expect(lockWhy(row({}), t)).toBeUndefined();
  });

  it('groups the rows in their order, and tells two rows of one name apart', () => {
    const a = row({ id: 'a', group: 'plugin', name: 'kit' });
    const b = row({ id: 'b', group: 'plugin', name: 'kit' });
    const c = row({ id: 'c', group: 'skill', name: 'pdf' });
    const groups = grouped({ rows: [a, c, b], problems: [], serversCheckedAt: null, truncated: false });
    expect(groups.plugin.map((r) => r.id)).toEqual(['a', 'b']);
    expect(groups.server).toEqual([]);
    expect(twins(groups.plugin, a)).toBe(true);
    expect(twins([a, c], a)).toBe(false);
  });

  it("opens the account website's page of a connector or a synced skill", () => {
    expect(accountSettingsUrl({ group: 'skill' })).toMatch(/^https:\/\/claude\.ai\//u);
    expect(accountSettingsUrl({ group: 'server' })).toMatch(/^https:\/\//u);
  });
});
