// The main window as each OS's Tauri config makes it (window.rs builds it from the config).
// Run: node --test scripts/
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const tauri = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'desktop', 'src-tauri');
const main = (name) =>
  JSON.parse(readFileSync(join(tauri, name), 'utf8')).app.windows.find((w) => w.label === 'main');

test('on macOS the first click into the window while another app is in front acts', () => {
  // Its title bar is the page's (an overlay title bar): without it the first press neither drags the
  // window nor reaches a row, a tab or the composer, and a second click is needed.
  const mac = main('tauri.macos.conf.json');
  assert.equal(mac.titleBarStyle, 'Overlay');
  assert.equal(mac.acceptFirstMouse, true);
});
