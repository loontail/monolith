// Renders the Monolith app icon (assets/icon/monolith.svg) to the PNGs the build uses.
//
//   node scripts/render-icon.mjs          -> assets/icon/monolith-1024.png, static/favicon.png
//   node scripts/render-icon.mjs --prune  -> removes the mobile, Store and 64px icons that
//                                            `tauri icon` also writes (Windows NSIS needs
//                                            only icon.ico and the PNGs in tauri.conf.json)
//
// `pnpm icons` runs both around `tauri icon`.

import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const iconsDir = join(root, 'src-tauri', 'icons');

if (process.argv.includes('--prune')) {
  for (const sub of ['android', 'ios']) {
    rmSync(join(iconsDir, sub), { recursive: true, force: true });
  }
  for (const name of readdirSync(iconsDir)) {
    if (/^(Square\d+x\d+Logo|StoreLogo|64x64)\.png$/.test(name)) {
      rmSync(join(iconsDir, name));
    }
  }
  console.log('pruned mobile, Store and 64px icons');
} else {
  const svg = readFileSync(join(root, 'assets', 'icon', 'monolith.svg'), 'utf8');
  const render = (size) =>
    new Resvg(svg, { fitTo: { mode: 'width', value: size }, font: { loadSystemFonts: false } })
      .render()
      .asPng();
  writeFileSync(join(root, 'assets', 'icon', 'monolith-1024.png'), render(1024));
  writeFileSync(join(root, 'static', 'favicon.png'), render(64));
  if (!existsSync(iconsDir)) {
    throw new Error(`missing ${iconsDir}`);
  }
  console.log('rendered assets/icon/monolith-1024.png and static/favicon.png');
}
