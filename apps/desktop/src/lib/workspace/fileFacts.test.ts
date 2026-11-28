// What the header and the popover say of a file, and what its popover writes.

import { describe, expect, it } from 'vitest';
import { en } from '$lib/i18n/en';
import type { RootInfo } from '$lib/ipc/bindings';
import type { TabTarget } from '$lib/layout/strip';
import {
  breaksText,
  chosenEncoding,
  crumbsOf,
  encodingText,
  ENCODINGS,
  folderOf,
  indentText,
  kindText,
  languageText,
  positionText,
  relativeOf,
  serverRowText,
} from './fileFacts';
import { convertedIndent } from './indent';
import { preserveCase } from './find/preview';
import type { FolderState } from './lsp/clients.svelte';
import type { LaunchPreview } from './lsp/port';

const target = (path: string, base = 'C:\\src\\atlas'): TabTarget => ({
  scope: { kind: 'project', id: 'p1' },
  base,
  path,
});
const root = (kind: RootInfo['kind'], name = 'atlas') => ({ kind, name });

describe('a file’s folder', () => {
  it('is relative to the project, and named by any other root first', () => {
    expect(folderOf(target('crates/runtime/src/session.rs'), root('project'))).toBe('crates/runtime/src');
    expect(folderOf(target('Cargo.toml'), root('project'))).toBe('');
    expect(folderOf(target('Cargo.toml'), null)).toBe('');
    expect(folderOf(target('src/a.rs'), root('worktree', 'fix-usage'))).toBe('fix-usage/src');
    expect(folderOf(target('a.rs'), root('addedDir', 'shared'))).toBe('shared');
  });

  it('is a step of the tree for each folder, its root first where that is not the project', () => {
    expect(crumbsOf(target('apps/desktop/main.ts'), root('project'))).toEqual([
      { name: 'apps', path: 'apps' },
      { name: 'desktop', path: 'apps/desktop' },
    ]);
    expect(crumbsOf(target('Cargo.toml'), root('project'))).toEqual([]);
    expect(crumbsOf(target('src/a.rs'), root('worktree', 'fix-usage'))).toEqual([
      { name: 'fix-usage', path: '' },
      { name: 'src', path: 'src' },
    ]);
    expect(crumbsOf(target('', 'D:\\notes\\todo.txt'), root('pick', 'todo.txt'))).toEqual([]);
  });

  it('is the whole one of a picked file', () => {
    expect(folderOf(target('', 'D:\\notes\\2026\\todo.txt'), root('pick', 'todo.txt'))).toBe(
      'D:\\notes\\2026',
    );
    expect(relativeOf(target('', 'D:\\notes\\todo.txt'))).toBeNull();
    expect(relativeOf(target('src/a.rs'))).toBe('src\\a.rs');
    expect(relativeOf(target('src/a.rs', '/home/u/atlas'))).toBe('src/a.rs');
  });
});

describe('the facts of a text', () => {
  it('are in words', () => {
    const cursor = { line: 91, col: 9, ranges: 1, selected: 0 };
    expect(positionText(cursor)).toBe('Ln 91, Col 9');
    expect(positionText({ ...cursor, selected: 24 })).toBe('Ln 91, Col 9, 24 selected');
    expect(positionText({ ...cursor, ranges: 3, selected: 9 })).toBe('3 selections');
    expect(languageText('Rust', false)).toBe('Rust');
    expect(languageText('Rust', true)).toBe('Rust, no highlighting');
    expect(languageText(null, true)).toBe('Plain text');
    expect(indentText({ tabs: false, size: 4 })).toBe('4 spaces');
    expect(indentText({ tabs: true, size: 4 })).toBe('Tabs, 4');
    expect([breaksText('lf'), breaksText('crlf'), breaksText('mixed')]).toEqual(['LF', 'CRLF', 'Mixed']);
    const meta = { encoding: 'UTF-8', bom: false, source: 'utf8' as const };
    expect(encodingText(meta)).toBe('UTF-8');
    expect(encodingText({ ...meta, bom: true })).toBe('UTF-8 with BOM');
    expect(encodingText({ encoding: 'windows-1251', bom: false, source: 'guess' })).toBe(
      'windows-1251, guessed',
    );
    expect(kindText('archive')).toBe('Archive');
  });

  it('keep the encoding the user chose when the file is read again, and only that one', () => {
    const meta = { encoding: 'windows-1251', bom: false, source: 'requested' as const };
    expect(chosenEncoding(meta)).toBe('windows-1251');
    expect(chosenEncoding({ ...meta, source: 'guess' })).toBeNull();
    expect(chosenEncoding({ encoding: 'UTF-8', source: 'utf8' })).toBeNull();
    expect(chosenEncoding(null)).toBeNull();
  });

  it('offer fifteen encodings, each with its words', () => {
    expect(ENCODINGS).toHaveLength(15);
    expect(new Set(ENCODINGS.map(([id]) => id)).size).toBe(15);
    for (const [, label] of ENCODINGS) expect(en[label]).toBeTruthy();
  });
});

describe('converting a line’s indentation', () => {
  it('keeps its columns', () => {
    const spaces = { tabs: false, size: 4 };
    const tabs = { tabs: true, size: 4 };
    expect(convertedIndent('\tfn', 4, spaces)).toBe('    ');
    expect(convertedIndent('  \tfn', 4, spaces)).toBe('    ');
    expect(convertedIndent('      fn', 4, tabs)).toBe('\t  ');
    // What is as asked, or not indented, is left alone.
    expect(convertedIndent('    fn', 4, spaces)).toBeNull();
    expect(convertedIndent('fn\t', 4, spaces)).toBeNull();
  });
});

describe('preserving the case of what is replaced', () => {
  it.each([
    ['SESSION', 'chat', 'CHAT'],
    ['session', 'Chat', 'chat'],
    ['Session', 'chat', 'Chat'],
    ['Session', 'liveChat', 'LiveChat'],
    ['sessionId', 'ChatId', 'chatId'],
    ['session-id', 'Chat-Key', 'chat-key'],
    ['Session-Id', 'chat-key', 'Chat-Key'],
    ['SESSION_ID', 'chat_key', 'CHAT_KEY'],
    ['session_ID', 'chat_key', 'chat_KEY'],
    ['Session_Id', 'chat', 'Chat'],
    ['42', 'chat', 'chat'],
    ['Имя', 'поле', 'Поле'],
    ['Session', '', ''],
  ])('%s with %s is %s', (match, text, out) => {
    expect(preserveCase(match, text)).toBe(out);
  });
});

describe('the popover’s Language server row', () => {
  const on = { state: 'installed', on: true };
  const preview = { launch: { name: 'rust-analyzer' } } as unknown as LaunchPreview;
  const server = (status: string) =>
    ({ kind: 'server', server: { status, name: 'rust-analyzer' } }) as unknown as FolderState;

  it('names the server only while it runs', () => {
    expect(serverRowText(on, server('running'))).toBe('rust-analyzer');
    expect(serverRowText(on, server('starting'))).toBe('Starting');
    expect(serverRowText(on, server('crashed'))).toBe('Stopped');
    expect(serverRowText(on, { kind: 'checking' })).toBe('Starting');
  });

  it('one that waits for the Review, or whose Start failed, is Stopped: it never ran', () => {
    expect(serverRowText(on, { kind: 'needsReview', preview })).toBe('Stopped');
    expect(serverRowText(on, { kind: 'error', code: 'storage', message: 'x' })).toBe('Stopped');
  });

  it('says what keeps it from running', () => {
    expect(serverRowText(on, { kind: 'untrusted', preview })).toBe('Folder is not trusted');
    expect(serverRowText({ state: 'notInstalled', on: true }, null)).toBe('Not installed');
    expect(serverRowText({ ...on, on: false }, null)).toBe('Off');
    expect(serverRowText(on, { kind: 'off' })).toBe('Off');
    // No row for a file whose language has no server, or before its server was looked at.
    expect(serverRowText(null, server('running'))).toBeNull();
    expect(serverRowText(on, null)).toBeNull();
  });
});
