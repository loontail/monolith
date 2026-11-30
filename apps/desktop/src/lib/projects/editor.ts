// What the icon editor of a project is given wherever it opens: the pencil of its page in Settings,
// the card of a project just added, and the side bar's Change icon… (lib/components/ui/MarkEdit,
// IconEditor).

import type { IconEditorProps } from '$lib/components/ui';
import { i18n } from '$lib/i18n/index.svelte';
import type { ProjectItem } from '$lib/ipc/client';
import { plainTitle } from '$lib/layout/title';
import type { ProjectMetaStore } from '$lib/stores/projectMeta.svelte';
import { editorLook, lookToStore, madeLook, projectLetters } from './look';

/** The editor of `project`; the colours of the others of `all` are marked. */
export function projectEditor(
  project: Pick<ProjectItem, 'id' | 'name' | 'path'>,
  all: readonly ProjectItem[],
  meta: ProjectMetaStore,
): Omit<IconEditorProps, 'oncancel' | 'ondraft' | 'flat'> {
  const made = madeLook(project);
  return {
    kind: 'project',
    name: plainTitle(project.name),
    sub: project.path,
    mono: true,
    value: editorLook(project, meta.of(project.id).look),
    made: projectLetters(project.name),
    reset: { glyph: 'initial', emoji: null, letters: null, color: made.color },
    used: all
      .filter((p) => p.id !== project.id)
      .map((p) => ({ color: meta.look(p).color ?? '', name: plainTitle(p.name) }))
      .filter((u) => u.color !== ''),
    onsave: async (look) =>
      (await meta.setLook(project.id, lookToStore(project, look))) ? null : i18n.t('mark.editor.notKept'),
  };
}
