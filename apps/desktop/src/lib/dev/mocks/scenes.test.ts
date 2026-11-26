// The scenes of scripts/ui and the dev mocks they run on: every flag a scene names exists.

import { describe, expect, it } from 'vitest';
import { FLAGS } from './areas';
import { VALUE_FLAGS, WINDOW_FLAGS } from './index';

interface Scenes {
  loadScenes(): Promise<{ scenes: Map<string, { mocks?: string } | (() => unknown)> }>;
}

async function mockFlags(): Promise<Map<string, readonly string[]>> {
  const path = new URL('../../../../../../scripts/ui/scenes.mjs', import.meta.url).href;
  const { loadScenes } = (await import(/* @vite-ignore */ path)) as Scenes;
  const { scenes } = await loadScenes();
  const out = new Map<string, readonly string[]>();
  for (const [name, scene] of scenes)
    if (typeof scene === 'object') out.set(name, (scene.mocks ?? '').split(','));
  return out;
}

/** It imports every scene file of scripts/ui: on a busy machine that takes more than 5 s. */
const IMPORTS_ALL_SCENES = 30_000;

describe('the flags of the scenes', () => {
  it('are known to the mocks, each in one place', { timeout: IMPORTS_ALL_SCENES }, async () => {
    const plain = new Set([...FLAGS, ...Object.keys(WINDOW_FLAGS)]);
    expect(plain.size).toBe(FLAGS.length + Object.keys(WINDOW_FLAGS).length);
    const scenes = await mockFlags();
    expect(scenes.size).toBeGreaterThan(400);
    const unknown: string[] = [];
    for (const [name, flags] of scenes)
      for (const flag of flags) {
        const [head = '', ...value] = flag.split(':');
        const known = value.length > 0 ? VALUE_FLAGS.includes(head) : plain.has(flag);
        if (!known) unknown.push(`${name}: ${flag}`);
      }
    expect(unknown).toEqual([]);
  });
});
