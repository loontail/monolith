// Search lists Git's commands only where they apply to the project in view (docs/design/redesign/git.md
// 5.1): while it is open, that project is watched and its checkout read, as an open view of it would be.
// Nothing is written, and nothing is read while Search is closed.

import type { GitProjects } from './projects.svelte';

/** While `project()` names a project, its list and the state of the checkout it shows are kept fresh. */
export function followSearch(git: GitProjects, project: () => string | null): () => void {
  return $effect.root(() => {
    $effect(() => {
      const id = project();
      if (id) return git.attach(id);
    });
    $effect(() => {
      const id = project();
      const repo = id ? git.shown(id, 'tab') : null;
      if (repo) return repo.look('panel');
    });
  });
}
