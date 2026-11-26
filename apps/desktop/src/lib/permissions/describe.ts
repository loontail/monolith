// What a permission rule says, as Settings, Permissions shows it (docs/design/redesign/
// context-tools.md 2.9): a command is the command, a file its path, a page its host, a server its tool.
// Only forms whose meaning the words keep are read; every other rule is shown as it is written, and the
// tooltip has that in any case. Hidden characters and line breaks show as tokens.

import { visibleLine } from '$lib/cards/visibleText';

/** Tools whose rules name files. */
const FILES = new Set(['Read', 'Edit', 'Write', 'NotebookEdit', 'Glob', 'Grep']);
/** Tools whose rules are commands. */
const COMMANDS = new Set(['Bash', 'PowerShell']);
/** Tools whose rules name one thing. */
const NAMED = new Set(['Skill', 'Agent']);

/** `x:*` is the old spelling of `x *`. */
const command = (text: string): string => (text.endsWith(':*') ? `${text.slice(0, -2)} *` : text);

/**
 * The path of a file rule as Windows writes it, or null for one that says more than a path: one from
 * the settings file's own folder (`/x`), an exception (`!x`), an escape.
 */
function path(pattern: string): string | null {
  if (/[\\!]/u.test(pattern)) return null;
  const whole = pattern.endsWith('/**') && pattern.length > 3 ? pattern.slice(0, -3) : pattern;
  const drive = /^\/\/([a-z])(\/.*)?$/iu.exec(whole);
  if (drive) return `${(drive[1] ?? '').toUpperCase()}:${(drive[2] ?? '\\').replaceAll('/', '\\')}`;
  if (whole.startsWith('/')) return null;
  const here = whole.startsWith('./') ? whole.slice(2) : whole;
  return here === '' ? null : here.replaceAll('/', '\\');
}

/** `mcp__server__tool`: the server and its tool; a server's every tool is the server. */
function server(name: string): string | null {
  const [, owner = '', tool = ''] = /^mcp__(.+?)(?:__(.*))?$/u.exec(name) ?? [];
  if (owner === '') return null;
  return tool === '' || tool === '*' ? owner : `${owner} ${tool}`;
}

function read(raw: string): string | null {
  const form = /^([A-Za-z][\w-]*)\(([^]*)\)$/u.exec(raw);
  if (!form) return raw.startsWith('mcp__') ? server(raw) : null;
  const [, tool = '', inside = ''] = form;
  const what = inside.trim();
  if (what === '') return null;
  if (what === '*') return tool;
  if (COMMANDS.has(tool)) return command(what);
  if (FILES.has(tool)) {
    const file = path(what);
    return file === null ? null : `${tool} ${file}`;
  }
  if (tool === 'WebFetch') return what.startsWith('domain:') ? `${tool} ${what.slice(7).trim()}` : null;
  return NAMED.has(tool) ? `${tool} ${command(what)}` : null;
}

/** A rule in words. */
export function describeRule(raw: string): string {
  return visibleLine(read(raw) ?? raw);
}
