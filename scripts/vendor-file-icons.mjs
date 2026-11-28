#!/usr/bin/env node
// DEV ONLY, not part of the gate: copies the file-type icons of the Files panel, the tabs and the
// file lists out of an unpacked material-icon-theme package (MIT), with its licence, into
// apps/desktop/static/file-icons/ (served as they are, each asked for where it is first shown) and
// writes the table that picks them by a name, apps/desktop/src/lib/components/ui/icons/files/table.ts.
//
//   node scripts/vendor-file-icons.mjs --from <folder of the unpacked package>
//
// Get the package with `npm pack material-icon-theme@<version>` in a folder of its own and unpack
// it there (`tar -xzf`); nothing of it is run, only its icons and its manifest are read.
//
// Only the icons named below are taken, and never one of a coding-agent vendor (`NEVER`): such a
// name, file or folder gets the plain icon of its kind. Every SVG is checked to be a drawing only
// (no script, no link, no embedded image). The result is reviewed and committed; the build reads
// only the copies.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SVG_DIR = join(root, 'apps', 'desktop', 'static', 'file-icons');
const TABLE = join(root, 'apps', 'desktop', 'src', 'lib', 'components', 'ui', 'icons', 'files', 'table.ts');

/** Icons of files, by their id in the theme. */
export const FILE_ICONS = [
  // Languages and their files.
  'typescript', 'typescript-def', 'javascript', 'javascript-map', 'react', 'react_ts', 'svelte',
  'svelte_ts', 'vue', 'angular', 'astro', 'rust', 'go', 'go-mod', 'python', 'python-misc', 'java',
  'javaclass', 'jar', 'kotlin', 'scala', 'groovy', 'gradle', 'maven', 'csharp', 'fsharp',
  'visualstudio', 'cpp', 'c', 'h', 'hpp', 'objective-c', 'objective-cpp', 'cuda', 'assembly', 'ruby',
  'gemfile', 'php', 'swift', 'dart', 'lua', 'luau', 'perl', 'r', 'julia', 'haskell', 'elixir',
  'erlang', 'clojure', 'ocaml', 'elm', 'zig', 'nim', 'odin', 'gleam', 'crystal', 'd', 'fortran',
  'lisp', 'racket', 'scheme', 'tcl', 'vala', 'verilog', 'vlang', 'solidity', 'mojo', 'haxe',
  'powershell', 'console', 'applescript', 'autohotkey', 'database', 'graphql', 'proto',
  'webassembly', 'shader', 'html', 'css', 'css-map', 'sass', 'less', 'stylus', 'postcss',
  'tailwindcss', 'json', 'json_schema', 'hjson', 'yaml', 'toml', 'xml', 'xaml', 'markdown', 'mdx',
  'mdsvex', 'tex', 'typst', 'jupyter', 'diff', 'http', 'handlebars', 'pug', 'ejs', 'twig', 'liquid',
  'jinja', 'nunjucks', 'templ', 'razor', 'vim', 'nix', 'terraform', 'hcl', 'cmake', 'makefile',
  'meson', 'bazel', 'nginx', 'caddy', 'docker', 'kubernetes', 'helm', 'vagrant', 'prisma', 'drizzle',
  'regedit',
  // Words, tables and the files a repository keeps.
  'document', 'table', 'word', 'powerpoint', 'pdf', 'epub', 'email', 'url', 'subtitles', 'log',
  'todo', 'changelog', 'authors', 'contributing', 'conduct', 'credits', 'license', 'unlicense',
  'readme', 'roadmap', 'citation', 'codeowners',
  // Pictures, sound, fonts, archives and programs.
  'image', 'svg', 'favicon', 'video', 'audio', 'font', 'zip', '3d', 'disc', 'exe', 'dll', 'lib',
  'figma', 'sketch', 'adobe-photoshop', 'adobe-illustrator', 'blender', 'drawio', 'excalidraw',
  'mermaid', 'lottie',
  // Settings and tools.
  'settings', 'tune', 'lock', 'key', 'certificate', 'editorconfig', 'git',
  'gitlab', 'circleci', 'azure-pipelines', 'appveyor', 'buildkite',
  'dependabot', 'renovate', 'husky', 'lefthook', 'pre-commit', 'commitlint', 'nodejs', 'npm', 'pnpm',
  'yarn', 'bun', 'deno', 'lerna', 'nx', 'turborepo', 'tsconfig', 'jsconfig', 'eslint', 'prettier',
  'biome', 'oxc', 'babel', 'swc', 'esbuild', 'vite', 'vitest', 'webpack', 'rollup', 'rolldown',
  'parcel', 'jest', 'mocha', 'cypress', 'playwright', 'storybook', 'stylelint', 'tauri', 'uv',
  'poetry', 'ruff', 'pdm', 'svgo', 'test-ts', 'test-js', 'test-jsx', 'unity', 'godot',
  'godot-assets', 'android', 'robots', 'search', 'i18n', 'command', 'hex', 'virtual', 'tree',
  'sublime', 'vscode', 'browserlist', 'nodemon',
];

/** Folders with an icon of their own, by the theme's id without `folder-`; each comes with `-open`. */
export const FOLDER_ICONS = [
  'src', 'src-tauri', 'dist', 'scripts', 'docs', 'test', 'node', 'target', 'resource', 'config',
  'github', 'vscode', 'git', 'mock', 'plugin', 'lib', 'app', 'packages',
  'components', 'routes', 'css', 'sass', 'less', 'stylus', 'public', 'images', 'font', 'i18n',
  'tools', 'utils', 'hook', 'typescript', 'javascript', 'rust', 'python', 'go', 'java', 'kotlin',
  'dart', 'php', 'lua', 'r', 'scala', 'svelte', 'vue', 'examples', 'benchmark',
  'migrations', 'seeders', 'windows', 'linux', 'macos', 'ios', 'android', 'desktop', 'mobile',
  'coverage', 'server', 'client', 'api', 'ui', 'development', 'views', 'store', 'layout', 'husky',
  'temp', 'log', 'include', 'interface', 'shared', 'core', 'helper', 'environment', 'secure', 'keys',
  'private', 'database', 'docker', 'ci', 'kubernetes', 'helm', 'terraform', 'nginx', 'template',
  'theme', 'audio', 'video', 'download', 'upload', 'archive', 'backup', 'export', 'import', 'json',
  'markdown', 'svg', 'shader', 'debug', 'error', 'event', 'features', 'functions', 'home', 'job',
  'link', 'mail', 'messages', 'middleware', 'content', 'project', 'review', 'rules', 'sandbox',
  'snippet', 'tasks', 'trash', 'update', 'container', 'connection', 'controller', 'constant',
  'filter', 'generator', 'global', 'guard', 'input', 'meta', 'other', 'pipe', 'policy', 'queue',
  'resolver', 'stack', 'syntax', 'toc', 'vm', 'webpack', 'storybook', 'cypress', 'gradle', 'graphql',
  'proto', 'prisma', 'powershell', 'console', 'command', 'batch', 'admin', 'animation',
  'attachment', 'class', 'cluster', 'decorators', 'directive', 'dump', 'enum', 'form', 'mappings',
  'element', 'license', 'pdf', 'unity', 'godot', 'blender', 'sublime', 'intellij', 'jupyter', 'yarn',
  'eslint', 'turborepo', 'gulp',
];

/**
 * Names this app never draws a mark for (constraints, item 6): coding agents and their vendors.
 * Their files and folders get the icon of their kind (CLAUDE.md is Markdown, .claude a folder).
 */
export const NEVER = /claude|anthropic|openai|chatgpt|codex|copilot|cursor|gemini|cline|opencode|coderabbit|windsurf|codeium|tabnine|aider|kiro|agent|skill|prompt|instructions|warp/i;

/** What the theme leaves to a language but a file name says (Cargo's files are Rust's). */
export const EXTRA_NAMES = {
  'cargo.toml': 'rust',
  'rust-toolchain': 'rust',
  'rust-toolchain.toml': 'rust',
  'rustfmt.toml': 'rust',
  '.rustfmt.toml': 'rust',
  'clippy.toml': 'rust',
  '.clippy.toml': 'rust',
  'deny.toml': 'rust',
};

/** A folder's name as the table keeps it: `.github`, `_src`, `-src` and `__src__` are `github`, `src`. */
export const folderBase = (name) =>
  name
    .toLowerCase()
    .replace(/^__(.+)__$/u, '$1')
    .replace(/^[._-]/u, '');

/**
 * An SVG that only draws: no script, no handler, no style sheet, no link out, no embedded document
 * or picture. A `<use>` may repeat a shape of the same file (`href="#a"`).
 */
export function drawingOnly(svg) {
  if (!/^\s*<svg[\s>]/u.test(svg)) return 'not an SVG';
  if (/<script|<foreignObject|<image|<style|<iframe|<a[\s>]|<!entity|<!doctype/iu.test(svg))
    return 'an element that is not a drawing';
  if (/\son[a-z]+\s*=/iu.test(svg)) return 'an event handler';
  if (/\ssrc\s*=|(?:^|[\s:])href\s*=\s*["'](?!#)/iu.test(svg)) return 'a link';
  if (/url\(\s*['"]?(?!#)/iu.test(svg)) return 'an outside reference';
  return null;
}

/**
 * What to copy and the table: `{ icons: id[], light: id[], names, extensions, folders, dropped }`.
 * `manifest` is the theme's dist/material-icons.json; `has(id)` says whether its file exists.
 */
export function select(manifest, has = () => true) {
  const defs = manifest.iconDefinitions;
  const wanted = new Set(['file', 'folder', 'folder-open']);
  for (const id of FILE_ICONS) wanted.add(id);
  for (const id of FOLDER_ICONS) {
    wanted.add(`folder-${id}`);
    wanted.add(`folder-${id}-open`);
  }
  const icons = [...wanted].filter((id) => !NEVER.test(id) && defs[id] && has(id)).sort();
  const taken = new Set(icons);
  const missing = [...wanted].filter((id) => !taken.has(id) && !NEVER.test(id)).sort();
  const light = icons.filter((id) => defs[`${id}_light`] && has(`${id}_light`));
  const dropped = [];
  const keep = (key, id) => {
    if (!taken.has(id) || key.includes('/')) return false;
    if (NEVER.test(key)) {
      dropped.push(key);
      return false;
    }
    return true;
  };
  const names = {};
  for (const [key, id] of Object.entries(manifest.fileNames)) if (keep(key, id)) names[key.toLowerCase()] = id;
  for (const [key, id] of Object.entries(EXTRA_NAMES)) if (taken.has(id)) names[key] = id;
  const extensions = {};
  for (const [key, id] of Object.entries(manifest.fileExtensions))
    if (keep(key, id)) extensions[key.toLowerCase()] = id;
  const folders = {};
  for (const [key, id] of Object.entries(manifest.folderNames)) {
    if (!keep(key, id) || !taken.has(`${id}-open`)) continue;
    const base = folderBase(key);
    if (!(base in folders)) folders[base] = id.slice('folder-'.length);
  }
  return { icons, light, names, extensions, folders, dropped: [...new Set(dropped)].sort(), missing };
}

const sorted = (record) => Object.fromEntries(Object.entries(record).sort(([a], [b]) => (a < b ? -1 : 1)));

/** The table module, before prettier. */
export function tableSource(version, picked) {
  const record = (name, doc, value) =>
    `/** ${doc} */\nexport const ${name}: Readonly<Record<string, string>> = ${JSON.stringify(sorted(value))};\n`;
  return [
    `// Written by scripts/vendor-file-icons.mjs from material-icon-theme ${version} (MIT); run it again`,
    '// rather than editing. Keys are lower case; the values name the SVGs in static/file-icons/.',
    '',
    record('FILE_NAMES', 'Whole file names.', picked.names),
    record('EXTENSIONS', 'What follows a dot of the name, the longest first: `d.ts` before `ts`.', picked.extensions),
    record('FOLDERS', 'Folders (`folderBase` of their name) to the icon after `folder-`; open, it ends in `-open`.', picked.folders),
    `/** The icons with a copy for the light theme, \`<id>_light\`. */\nexport const LIGHT: readonly string[] = ${JSON.stringify(picked.light)};\n`,
  ].join('\n');
}

async function main(argv) {
  const at = argv.indexOf('--from');
  const from = at >= 0 ? argv[at + 1] : undefined;
  if (!from) {
    console.error('Usage: node scripts/vendor-file-icons.mjs --from <folder of the unpacked package>');
    return 2;
  }
  const pkg = resolve(from);
  const { name, version, license } = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8'));
  if (name !== 'material-icon-theme' || license !== 'MIT') throw new Error(`${pkg} is not material-icon-theme (MIT)`);
  const manifest = JSON.parse(readFileSync(join(pkg, 'dist', 'material-icons.json'), 'utf8'));
  const fileOf = (id) => {
    const path = manifest.iconDefinitions[id]?.iconPath;
    return path ? resolve(pkg, 'dist', path) : null;
  };
  const has = (id) => {
    const file = fileOf(id);
    return file !== null && existsSync(file);
  };
  const picked = select(manifest, has);
  if (picked.missing.length > 0) console.log(`vendor-file-icons: not in this version: ${picked.missing.join(', ')}`);

  const svgDir = SVG_DIR;
  rmSync(svgDir, { recursive: true, force: true });
  mkdirSync(svgDir, { recursive: true });
  for (const id of [...picked.icons, ...picked.light.map((l) => `${l}_light`)]) {
    const svg = readFileSync(fileOf(id), 'utf8');
    const problem = drawingOnly(svg);
    if (problem) throw new Error(`${id}.svg has ${problem}`);
    writeFileSync(join(svgDir, `${id}.svg`), `${svg.trim()}\n`);
  }
  copyFileSync(join(pkg, 'LICENSE'), join(svgDir, 'LICENSE'));

  const require = createRequire(join(root, 'apps', 'desktop', 'package.json'));
  const prettier = require('prettier');
  const target = TABLE;
  const options = (await prettier.resolveConfig(target)) ?? {};
  // A TypeScript file needs none of the plugins, which prettier would look for beside the working folder.
  const format = { ...options, plugins: [], overrides: undefined, filepath: target };
  writeFileSync(target, await prettier.format(tableSource(version, picked), format));

  const count = readdirSync(svgDir).filter((name) => name.endsWith('.svg')).length;
  console.log(
    `vendor-file-icons: ${count} SVGs, ${Object.keys(picked.names).length} names, ` +
      `${Object.keys(picked.extensions).length} extensions, ${Object.keys(picked.folders).length} folders; ` +
      `left out: ${picked.dropped.join(', ') || 'nothing'}`,
  );
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then(
    (code) => (process.exitCode = code),
    (error) => {
      console.error(`vendor-file-icons: ${error.message}`);
      process.exitCode = 1;
    },
  );
}
