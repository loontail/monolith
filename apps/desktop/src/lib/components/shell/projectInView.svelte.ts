// The project in view, whose chats the side bar lists and whose colour the window's frame glows with
// (lib/frame.ts): the one picked in the switcher, else the one of the tab on screen, else the first
// pinned one, else the first one (`shownProject`); none before the lists are read, or without them.

import { tintFrame } from '$lib/frame';
import type { ProjectItem } from '$lib/ipc/client';
import { app, layout, projectMeta } from '$lib/stores';
import { shownProject } from './side';
import { side } from './sideState.svelte';
import { noCore } from './start';

/** The project the side bar lists; null before the lists are read, or where they could not be. */
export function listedProject(): ProjectItem | null {
  if (!app.loaded || noCore() || app.lists === null) return null;
  const pinned = projectMeta.pinned(app.projects).map((p) => p.id);
  return shownProject(app.projects, side.picked, layout.projectId, pinned);
}

/** Keeps the frame under `root` in the colour of the project in view until the returned function is called. */
export function followFrame(root: HTMLElement): () => void {
  const stop = $effect.root(() => {
    $effect(() => {
      const project = listedProject();
      tintFrame(root, project ? projectMeta.look(project).color : null);
    });
  });
  return () => {
    stop();
    tintFrame(root, null);
  };
}
