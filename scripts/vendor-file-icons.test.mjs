// Tests of the file-type icons' vendoring (no package, no network): node --test scripts/*.test.mjs

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawingOnly, folderBase, NEVER, select } from './vendor-file-icons.mjs';

const manifest = {
  iconDefinitions: Object.fromEntries(
    [
      'file',
      'folder',
      'folder-open',
      'rust',
      'markdown',
      'readme',
      'claude',
      'folder-src',
      'folder-src-open',
      'folder-claude',
      'folder-claude-open',
      'toml',
      'toml_light',
    ].map((id) => [id, { iconPath: `./../icons/${id}.svg` }]),
  ),
  fileNames: { 'README.md': 'readme', 'claude.md': 'claude', 'Cargo.toml': 'toml', '.config/x.json': 'rust' },
  fileExtensions: { rs: 'rust', md: 'markdown', toml: 'toml' },
  folderNames: {
    src: 'folder-src',
    '.src': 'folder-src',
    __src__: 'folder-src',
    '.claude': 'folder-claude',
  },
};

test('takes the icons it names, and never a coding agent', () => {
  const picked = select(manifest);
  assert.ok(picked.icons.includes('rust') && picked.icons.includes('folder-src-open'));
  assert.deepEqual(
    picked.icons.filter((id) => NEVER.test(id)),
    [],
  );
  assert.equal(picked.names['claude.md'], undefined);
  assert.equal(picked.names['readme.md'], 'readme');
  // Cargo's files are Rust's, whatever the theme says.
  assert.equal(picked.names['cargo.toml'], 'rust');
  assert.equal(picked.names['.config/x.json'], undefined);
  assert.equal(picked.extensions.rs, 'rust');
  assert.deepEqual(picked.folders, { src: 'src' });
  assert.deepEqual(picked.light, ['toml']);
});

test('a folder is known by its bare name', () => {
  assert.equal(folderBase('.GitHub'), 'github');
  assert.equal(folderBase('__tests__'), 'tests');
  assert.equal(folderBase('_src'), 'src');
  assert.equal(folderBase('-src'), 'src');
});

test('a picture only draws', () => {
  const ok = '<svg viewBox="0 0 16 16"><defs><path id="a" d="M0 0h1"/></defs><use xlink:href="#a"/></svg>';
  assert.equal(drawingOnly(ok), null);
  assert.ok(drawingOnly('<svg><script>alert(1)</script></svg>'));
  assert.ok(drawingOnly('<svg onload="x()"></svg>'));
  assert.ok(drawingOnly('<svg><use href="https://example.invalid/a.svg#b"/></svg>'));
  assert.ok(drawingOnly('<svg><image href="data:image/png;base64,AA"/></svg>'));
  assert.ok(drawingOnly('<svg><path fill="url(https://example.invalid/x)"/></svg>'));
  assert.ok(drawingOnly('<html></html>'));
});
