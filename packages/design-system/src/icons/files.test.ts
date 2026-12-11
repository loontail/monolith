// The file-type icons: the icon a name gets, that every icon the table names is there and no
// picture is left over, that each picture only draws, and that none is a coding agent's mark.

import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { folderBase, iconId, iconUrl } from './files/set';
import { EXTENSIONS, FILE_NAMES, FOLDERS, LIGHT } from './files/table';

const SVG = fileURLToPath(new URL('../../../../apps/desktop/static/file-icons/', import.meta.url));
const pictures = readdirSync(SVG).filter((name) => name.endsWith('.svg'));
const ids = new Set(pictures.map((name) => name.slice(0, -'.svg'.length)));
// Read before the tests: 600 small files take longer than a test's time on a busy machine.
const drawings = pictures.map((name) => [name, readFileSync(`${SVG}${name}`, 'utf8')] as const);

describe('the icon of a name', () => {
  it('is that of the whole name, of what follows a dot, else the plain one', () => {
    const cases: [string, string][] = [
      ['package.json', 'nodejs'],
      ['Cargo.toml', 'rust'],
      ['Cargo.lock', 'lock'],
      ['.gitignore', 'git'],
      ['.gitattributes', 'git'],
      ['Dockerfile', 'docker'],
      ['docker-compose.yml', 'docker'],
      ['Makefile', 'makefile'],
      ['README.md', 'readme'],
      ['LICENSE', 'license'],
      ['LICENSE-MIT', 'license'],
      ['tsconfig.json', 'tsconfig'],
      ['pnpm-lock.yaml', 'pnpm'],
      ['package-lock.json', 'nodejs'],
      ['.editorconfig', 'editorconfig'],
      ['.env', 'tune'],
      ['.env.local', 'tune'],
      ['main.rs', 'rust'],
      ['app.ts', 'typescript'],
      ['app.test.ts', 'test-ts'],
      ['index.d.ts', 'typescript-def'],
      ['View.tsx', 'react_ts'],
      ['App.svelte', 'svelte'],
      ['Main.vue', 'vue'],
      ['main.go', 'go'],
      ['tool.py', 'python'],
      ['Main.java', 'java'],
      ['Main.kt', 'kotlin'],
      ['Program.cs', 'csharp'],
      ['main.cpp', 'cpp'],
      ['main.c', 'c'],
      ['main.h', 'h'],
      ['app.rb', 'ruby'],
      ['index.php', 'php'],
      ['App.swift', 'swift'],
      ['query.sql', 'database'],
      ['run.sh', 'console'],
      ['check.ps1', 'powershell'],
      ['build.bat', 'console'],
      ['index.html', 'html'],
      ['theme.css', 'css'],
      ['theme.scss', 'sass'],
      ['data.json', 'json'],
      ['config.yaml', 'yaml'],
      ['config.toml', 'toml'],
      ['layout.xml', 'xml'],
      ['notes.md', 'markdown'],
      ['table.csv', 'table'],
      ['notes.txt', 'document'],
      ['logo.png', 'image'],
      ['logo.svg', 'svg'],
      ['clip.mp4', 'video'],
      ['sound.mp3', 'audio'],
      ['font.woff2', 'font'],
      ['bundle.zip', 'zip'],
      ['report.docx', 'word'],
      ['sheet.xlsx', 'table'],
      ['slides.pptx', 'powerpoint'],
      ['manual.pdf', 'pdf'],
      ['setup.exe', 'exe'],
      ['unknown', 'file'],
      ['name.unknownext', 'file'],
    ];
    expect(cases.filter(([name, id]) => iconId(name, false) !== id)).toEqual([]);
  });

  it('of a folder says what it holds, open or closed', () => {
    expect(iconId('src', true)).toBe('folder-src');
    expect(iconId('src', true, true)).toBe('folder-src-open');
    expect(iconId('.github', true)).toBe('folder-github');
    expect(iconId('node_modules', true)).toBe('folder-node');
    expect(iconId('Docs', true)).toBe('folder-docs');
    expect(iconId('tests', true)).toBe('folder-test');
    expect(iconId('scripts', true)).toBe('folder-scripts');
    expect(iconId('target', true)).toBe('folder-target');
    expect(iconId('dist', true)).toBe('folder-dist');
    expect(iconId('assets', true)).toBe('folder-resource');
    expect(iconId('.vscode', true)).toBe('folder-vscode');
    expect(iconId('config', true)).toBe('folder-config');
    expect(iconId('anything', true)).toBe('folder');
    expect(iconId('anything', true, true)).toBe('folder-open');
    expect(folderBase('__tests__')).toBe('tests');
  });

  it('of a coding agent is the plain one of its kind', () => {
    expect(iconId('CLAUDE.md', false)).toBe('markdown');
    expect(iconId('AGENTS.md', false)).toBe('markdown');
    expect(iconId('.claude', true)).toBe('folder');
    expect(iconId('.cursor', true)).toBe('folder');
    const marks = /claude|anthropic|openai|chatgpt|codex|copilot|cursor|gemini/iu;
    expect([...ids].filter((id) => marks.test(id))).toEqual([]);
    const keys = [...Object.keys(FILE_NAMES), ...Object.keys(EXTENSIONS), ...Object.keys(FOLDERS)];
    expect(keys.filter((key) => marks.test(key))).toEqual([]);
  });

  it('has a picture, its light copy in the light theme', () => {
    expect(iconUrl('rust', 'dark')).toBe('/file-icons/rust.svg');
    const light = LIGHT[0] as string;
    expect(iconUrl(light, 'light')).toBe(`/file-icons/${light}_light.svg`);
    expect(iconUrl(light, 'dark')).toBe(`/file-icons/${light}.svg`);
    expect(iconUrl('no-such-icon', 'dark')).toBeNull();
  });
});

describe('the pictures', () => {
  it('are there for every icon the table names, with their licence, and none is left over', () => {
    expect(readdirSync(SVG)).toContain('LICENSE');
    const named = new Set([
      'file',
      'folder',
      'folder-open',
      ...Object.values(FILE_NAMES),
      ...Object.values(EXTENSIONS),
    ]);
    for (const id of Object.values(FOLDERS)) named.add(`folder-${id}`).add(`folder-${id}-open`);
    for (const id of LIGHT) named.add(`${id}_light`);
    expect([...named].filter((id) => !ids.has(id))).toEqual([]);
    expect([...ids].filter((id) => !named.has(id) && !named.has(id.replace(/-open$/u, '')))).toEqual([]);
  });

  it('only draw: no script, no handler, no style sheet, no link out', () => {
    const bad = drawings.filter(([, svg]) => {
      return (
        !/^<svg[\s>]/u.test(svg) ||
        /<script|<foreignObject|<image|<style|<iframe|<a[\s>]|<!entity|<!doctype/iu.test(svg) ||
        /\son[a-z]+\s*=/iu.test(svg) ||
        /\ssrc\s*=|(?:^|[\s:])href\s*=\s*["'](?!#)/iu.test(svg) ||
        /url\(\s*['"]?(?!#)/iu.test(svg)
      );
    });
    expect(bad).toEqual([]);
  });
});
