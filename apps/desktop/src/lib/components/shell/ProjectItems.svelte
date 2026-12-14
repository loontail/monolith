<script lang="ts">
  // The rows of a project's menu, on the right click of the side bar's switcher and of a row of its
  // list of projects: Pin to the top (or Unpin), Change icon… (the dialog of its icon), Rename (F2:
  // in place, in the switcher, which shows the project for it), Open in Explorer, Open Git (among its
  // own tabs) and, after a line, Remove from Monolith, which asks first. Each runs on the user's
  // click only; `done` follows each that opens something else.
  import { Menu } from '@monolith/design-system';
  import { FolderOpen, Git, Palette, Pen, Pin, PinOff, Trash2 } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectItem } from '$lib/ipc/client';
  import { app, layout, projectMeta, projects } from '$lib/stores';
  import { side } from './sideState.svelte';

  let { project, done }: { project: ProjectItem; done?: () => void } = $props();
  const t = i18n.t;

  let pinned = $derived(projectMeta.isPinned(project.id));

  /** Runs what the row does, then what follows it. */
  const then = (run: () => void) => () => {
    run();
    done?.();
  };
</script>

<Menu.Item
  icon={pinned ? PinOff : Pin}
  iconSize={16}
  onselect={() => void projectMeta.pin(app.projects, project.id, !pinned)}
>
  {t(pinned ? 'shell.side.unpinProject' : 'shell.side.pinProject')}
</Menu.Item>
<Menu.Item
  icon={Palette}
  iconSize={16}
  onselect={then(() => {
    projectMeta.editing = { id: project.id };
  })}
>
  {t('project.look.change')}
</Menu.Item>
<Menu.Item icon={Pen} iconSize={16} keys="F2" onselect={then(() => side.renameProject(project.id))}>
  {t('project.rename')}
</Menu.Item>
<Menu.Divider />
<Menu.Item
  icon={FolderOpen}
  iconSize={16}
  disabled={project.missing}
  onselect={then(() => void projects.reveal(project.id))}
>
  {t('project.reveal')}
</Menu.Item>
<Menu.Item
  icon={Git}
  iconSize={16}
  disabled={project.missing}
  onselect={then(() => layout.openGit(project.id))}
>
  {t('shell.side.openGit')}
</Menu.Item>
<Menu.Divider />
<Menu.Item
  icon={Trash2}
  iconSize={16}
  danger
  onselect={then(() => {
    projects.removing = project.id;
  })}
>
  {t('project.remove')}
</Menu.Item>
