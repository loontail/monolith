<script lang="ts">
  // The rows of a project's menu, on its tile's right click and behind ⋯ in the head of its list:
  // Pin to the top (or Unpin), Change icon…, Rename (in place, in the head of its list), Open in
  // Explorer, Open Git (among its own tabs) and, after a line, Remove from Monolith, which asks
  // first. Each runs on the user's click only.
  import { Menu } from '$lib/components/ui';
  import { FolderOpen, Git, Palette, Pen, Pin, PinOff, Trash2 } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectItem } from '$lib/ipc/client';
  import { app, layout, projectMeta, projects } from '$lib/stores';
  import { side } from './sideState.svelte';

  let { project }: { project: ProjectItem } = $props();
  const t = i18n.t;

  let pinned = $derived(projectMeta.isPinned(project.id));
</script>

<Menu.Item
  icon={pinned ? PinOff : Pin}
  iconSize={16}
  onselect={() => void projectMeta.pin(app.projects, project.id, !pinned)}
>
  {t(pinned ? 'shell.side.unpinProject' : 'shell.side.pinProject')}
</Menu.Item>
<Menu.Item icon={Palette} iconSize={16} onselect={() => (projectMeta.editing = { id: project.id })}>
  {t('project.look.change')}
</Menu.Item>
<Menu.Item
  icon={Pen}
  iconSize={16}
  keys="F2"
  onselect={() => side.renameProject(project.id, !layout.sideBar)}
>
  {t('project.rename')}
</Menu.Item>
<Menu.Divider />
<Menu.Item
  icon={FolderOpen}
  iconSize={16}
  disabled={project.missing}
  onselect={() => void projects.reveal(project.id)}
>
  {t('project.reveal')}
</Menu.Item>
<Menu.Item icon={Git} iconSize={16} disabled={project.missing} onselect={() => layout.openGit(project.id)}>
  {t('shell.side.openGit')}
</Menu.Item>
<Menu.Divider />
<Menu.Item icon={Trash2} iconSize={16} danger onselect={() => (projects.removing = project.id)}>
  {t('project.remove')}
</Menu.Item>
