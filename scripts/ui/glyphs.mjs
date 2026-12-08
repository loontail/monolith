// Scenes of New chat's field of signs (components/home/glyphView.ts): while the pointer moves over it
// the field is drawn at every frame of the screen, so the light under the pointer keeps up with it;
// at rest it is drawn 15 times a second; under a modal dialog not at all. Its draws are counted at
// the canvas (WebGL's instanced draw, or the 2D canvas's stamps of a frame).

import { checked, openSettings, pause, same } from './lib.mjs';

const NEW_CHAT = 'ref,open:working,tabs:git=atlas+new=atlas,column:files';

/** Starts counting the field's frames; `count()` reads them. */
const counting = (page) =>
  page.evaluate(() => {
    window.__glyphFrames = 0;
    const gl = window.WebGL2RenderingContext?.prototype;
    if (gl && !gl.__counted) {
      const draw = gl.drawArraysInstanced;
      gl.drawArraysInstanced = function (...args) {
        if (this.canvas?.hasAttribute?.('data-glyph-field')) window.__glyphFrames++;
        return draw.apply(this, args);
      };
      gl.__counted = true;
    }
    const flat = window.CanvasRenderingContext2D?.prototype;
    if (flat && !flat.__counted) {
      const clear = flat.clearRect;
      flat.clearRect = function (...args) {
        if (this.canvas?.hasAttribute?.('data-glyph-field')) window.__glyphFrames++;
        return clear.apply(this, args);
      };
      flat.__counted = true;
    }
  });
const count = (page) => page.evaluate(() => window.__glyphFrames);
/** The screen's own frames in `ms`, as the page's clock has them. */
const screenFrames = (page, ms) =>
  page.evaluate(
    (ms) =>
      new Promise((done) => {
        let n = 0;
        const end = performance.now() + ms;
        const tick = (now) => {
          n++;
          if (now < end) requestAnimationFrame(tick);
          else done(n);
        };
        requestAnimationFrame(tick);
      }),
    ms,
  );

export const scenes = {
  'new-glyphs-rate': checked('new-glyphs-rate', NEW_CHAT, async (page) => {
    await page.locator('[data-glyph-field]').waitFor({ timeout: 20_000 });
    await pause(page, 600);
    await counting(page);
    const stage = await page.locator('[data-new-stage]').boundingBox();
    const [x, y] = [stage.x + stage.width * 0.08, stage.y + stage.height * 0.85];
    // The pointer moves over the field for a second, a step every 16 ms.
    await page.mouse.move(x, y);
    const before = await count(page);
    const moving = screenFrames(page, 1000);
    for (let i = 0; i < 60; i++) {
      await page.mouse.move(x + (i % 30) * 6, y - (i % 20) * 3);
      await pause(page, 16);
    }
    const frames = await moving;
    const drawn = (await count(page)) - before;
    if (drawn < Math.min(frames, 60) * 0.7)
      throw new Error(`under the pointer: ${drawn} frames drawn while the screen drew ${frames}`);
    // Away, its trail faded: the rate at rest.
    await page.mouse.move(2, 2);
    await pause(page, 2500);
    const resting = await count(page);
    await pause(page, 1000);
    const rest = (await count(page)) - resting;
    if (rest > 18 || rest < 8) throw new Error(`at rest: ${rest} frames a second, not about 15`);
    // A modal dialog over the window: none.
    await openSettings(page);
    await pause(page, 500);
    const covered = await count(page);
    await pause(page, 1000);
    same('under Settings, frames drawn', (await count(page)) - covered, 0);
  }),
};
