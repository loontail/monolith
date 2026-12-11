// What the stories of a tab's view share: a `setup` that opens a file of a project of the dev mocks
// as the window's tab on screen, in the mode it asks for, and hands the story that tab.
//
//   parameters: { frame: 'bare', mocks: 'previews', setup: preview('chart.png') }
//   {#snippet template(args, context)}<Sheet><FileTab tab={context.loaded.tab} visible /></Sheet>{/snippet}
//
// The file is opened at the project's folder as the core gives it, so a world of a Mac (`os-mac`)
// has it at its own paths.

import type { FileMode, TabRef } from '$lib/layout/strip';
import { app, browser, layout } from '$lib/stores';
import { files } from '$lib/workspace/files';
import { openFile } from '$lib/workspace/open';
import type { BufferHandle } from '$lib/workspace/store.svelte';

/** The demo's project, whose `docs/previews` holds a file of every kind a viewer reads. */
export const PREVIEWS = 'mockp1/docs/previews';

/** What a story's template is given of `setup`: the tab. */
export interface TabContext {
  loaded: { tab: TabRef };
}

/** Opens `<project>/<path>` in `mode` (its own when none), then runs `then`. */
export const openSetup =
  (file: string, mode?: FileMode, then?: (tab: TabRef) => void | Promise<void>) =>
  async (): Promise<TabContext['loaded']> => {
    const [id = '', ...path] = file.split('/');
    const base = app.project(id)?.path;
    if (!base) throw new Error(`the mocks have no project ${id}`);
    openFile({ scope: { kind: 'project', id }, base, path: path.join('/') }, null, {
      ...(mode ? { mode } : {}),
      focus: 'none',
    });
    await then?.(layout.active);
    return { tab: layout.active };
  };

/** A browser tab at `address` (a new tab where none) as the tab on screen, then `then`. */
export const browserSetup =
  (address: string | null, then?: () => void | Promise<void>) => async (): Promise<TabContext['loaded']> => {
    browser.newTab(address);
    await then?.();
    return { tab: layout.active };
  };

/** A file of the demo's `docs/previews`, in its Preview. */
export const preview = (name: string, then?: (tab: TabRef) => void | Promise<void>) =>
  openSetup(`${PREVIEWS}/${name}`, 'preview', then);

/** The text of the tab on screen, once its editor has loaded it. */
async function bufferOnScreen(): Promise<
  BufferHandle & { apply?(spec: { changes: { from: number; insert: string } }): void }
> {
  const until = performance.now() + 10_000;
  for (;;) {
    const buffer = files.get(layout.active.id)?.buffer;
    if (buffer?.text) return buffer;
    if (performance.now() > until) throw new Error('the tab on screen has no text');
    await new Promise((done) => setTimeout(done, 50));
  }
}

/** `more` added at the end of the text on screen, as typing it there would: the file has edits. */
export async function typeAtEnd(more = '\n// mine'): Promise<void> {
  const buffer = await bufferOnScreen();
  buffer.apply?.({ changes: { from: buffer.text?.().length ?? 0, insert: more } });
}

/** The text on screen saved, as Ctrl+S saves it. */
export async function save(): Promise<void> {
  await (await bufferOnScreen()).save();
}
