// The reference beside the app: one page with every screen of the reference in both themes, its
// picture, the capture of its scene and where they differ (`ui-snapshot.mjs --against=<folder>`).
// The reference's folder is an argument: nothing of it is in the repository.

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { SCREENS, THEMES, WINDOW } from './reference.mjs';

/** A scene's name as part of a file's (a colon is no part of one on Windows). */
export const fileName = (scene) => scene.replaceAll(':', '-');

const escape = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
const address = (path) => pathToFileURL(path).href;

/** Where the two pictures of a screen are. */
function pictures(outDir, against, screen, theme) {
  return {
    reference: join(against, 'screens', theme.id, `${screen.id}.png`),
    capture: join(outDir, `${fileName(`${theme.prefix}:${screen.id}`)}-screenshot.png`),
  };
}

/** The screens with their captures, and those without one, as rows of the page. */
function rows(outDir, against, open) {
  const missing = [];
  const html = SCREENS.map((screen) => {
    const themes = THEMES.map((theme) => {
      const at = pictures(outDir, against, screen, theme);
      if (!existsSync(at.reference)) throw new Error(`no picture ${at.reference}`);
      if (!existsSync(at.capture)) {
        missing.push(`${theme.prefix}:${screen.id}`);
        return `<figure class="none"><figcaption>${theme.name}</figcaption><p>No capture.</p></figure>`;
      }
      // The picture has the window's border of one pixel.
      const reference = `<img class="reference" src="${address(at.reference)}" alt="">`;
      const capture = `<img src="${address(at.capture)}" alt="">`;
      return `<figure id="${theme.id}-${screen.id}" data-compare>
        <figcaption>${escape(screen.name)}, ${theme.name}: reference, app, difference</figcaption>
        <div class="pair"><span>${reference}</span><span>${capture}</span><span class="difference">${reference}${capture}</span></div>
      </figure>`;
    });
    const note = open.includes(screen.id) ? ' <small>(no area has taken it over yet)</small>' : '';
    const title = `${escape(screen.section)}: ${escape(screen.name)} <code>${screen.id}</code>${note}`;
    return `<section><h2>${title}</h2>${themes.join('')}</section>`;
  });
  return { html: html.join('\n'), missing };
}

/**
 * Writes <outDir>/compare.html. Returns its path and the scenes without a capture.
 * @param {string} outDir
 * @param {string} against the reference's folder
 * @param {readonly string[]} open the screens no area has taken over yet
 */
export function writeCompare(outDir, against, open = []) {
  const { html, missing } = rows(outDir, against, open);
  const path = join(outDir, 'compare.html');
  writeFileSync(
    path,
    `<!doctype html>
<meta charset="utf-8">
<title>Reference and app</title>
<style>
  body { margin: 16px; background: #16181a; color: #eceef0; font: 14px/1.5 system-ui, sans-serif; }
  h2 { font-size: 15px; margin: 32px 0 8px; }
  figure { margin: 0 0 16px; width: max-content; }
  figcaption { color: #a8aeb4; margin-bottom: 4px; }
  .none { opacity: .6; }
  .pair { display: flex; gap: 8px; }
  .pair span { position: relative; display: block; width: ${WINDOW.width}px; height: ${WINDOW.height}px; overflow: hidden; background: #000; }
  .pair img { position: absolute; left: 0; top: 0; }
  .pair img.reference { left: -1px; top: -1px; }
  .difference { isolation: isolate; }
  .difference img + img { mix-blend-mode: difference; }
</style>
<h1>Reference and app</h1>
<p>${missing.length === 0 ? 'Every screen has a capture.' : `${missing.length} of ${SCREENS.length * THEMES.length} without a capture.`}</p>
${html}
`,
  );
  return { path, missing };
}

/**
 * One picture per screen, <outDir>/compare/<theme>-<id>.png: the reference, the app, and where they
 * differ, side by side.
 * @param {import('playwright-core').Browser} browser one of our own: it opens a local page
 * @returns {Promise<string[]>} the files
 */
export async function shootCompare(browser, outDir, path) {
  const context = await browser.newContext({
    viewport: { width: 3 * WINDOW.width + 48, height: WINDOW.height + 64 },
    deviceScaleFactor: 1,
  });
  try {
    const page = await context.newPage();
    await page.goto(address(path), { waitUntil: 'load' });
    mkdirSync(join(outDir, 'compare'), { recursive: true });
    const files = [];
    for (const figure of await page.locator('[data-compare]').all()) {
      const file = join(outDir, 'compare', `${await figure.getAttribute('id')}.png`);
      await figure.screenshot({ path: file });
      files.push(relative(outDir, file));
    }
    return files;
  } finally {
    await context.close();
  }
}
