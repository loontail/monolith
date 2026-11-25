// Every scene of scripts/ui: the files here that export `scenes`, joined. A file is found by
// itself, so an area adds its own without touching another one's. A screen of the reference can
// have parts in several files (the shell's frame, the chat in it, the panel beside it): they are one
// scene. One that no area has taken over is shown as far as its own flags bring the window.

import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SCREENS, THEMES } from './reference.mjs';

const folder = dirname(fileURLToPath(import.meta.url));

/** Its parts as one scene: the flags of all, their steps in order, what each measures. */
function together(name, screen, theme, parts) {
  const sizes = {};
  for (const part of parts)
    for (const [what, size] of Object.entries(part.sizes)) {
      if (sizes[what] && JSON.stringify(sizes[what]) !== JSON.stringify(size))
        throw new Error(`scene ${name} has two sizes of ${what}`);
      sizes[what] = size;
    }
  return {
    mocks: ['ref', screen.flags, ...parts.map((p) => p.flags), `theme:${theme.id}`].filter(Boolean).join(','),
    run: async (page, tools) => {
      for (const part of parts) await part.run(page, tools);
    },
    ref: screen.id,
    sizes,
  };
}

/**
 * Joins files' scenes ([file, scenes][]): by name, each a function or `{ mocks, run, ref?, sizes? }`,
 * with every screen of the reference; and the screens that no file has a part of. A name two files
 * have is an error unless it is a screen's: one of them would never run.
 */
export function joinScenes(files) {
  const scenes = new Map();
  const from = new Map();
  const parts = new Map();
  for (const [file, own] of files)
    for (const [name, scene] of Object.entries(own)) {
      if (scene.ref) parts.set(name, [...(parts.get(name) ?? []), scene]);
      else if (from.has(name)) throw new Error(`scene ${name} is in ${from.get(name)} and in ${file}`);
      else {
        from.set(name, file);
        scenes.set(name, scene);
      }
    }
  const open = [];
  for (const screen of SCREENS)
    for (const theme of THEMES) {
      const name = `${theme.prefix}:${screen.id}`;
      const own = parts.get(name) ?? [];
      if (own.length === 0 && !open.includes(screen.id)) open.push(screen.id);
      scenes.set(name, together(name, screen, theme, own));
    }
  return { scenes, open };
}

/** The scenes of every file here. */
export async function loadScenes() {
  const files = [];
  for (const file of readdirSync(folder).sort()) {
    if (!file.endsWith('.mjs') || file === 'scenes.mjs') continue;
    const module = await import(pathToFileURL(join(folder, file)).href);
    if (module.scenes) files.push([file, module.scenes]);
  }
  return joinScenes(files);
}
