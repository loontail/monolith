<svelte:options runes />

<script lang="ts">
  // The dialogs that add a project beside the folder picker: New folder…, Clone a repository…, and
  // the card every new project of them and of the picker gets (`projects.making`, `projects.added`).
  // The icon's dialog the card opens lies over them (APP_DIALOGS).
  import AddedProjectDialog from './AddedProjectDialog.svelte';
  import CloneProjectDialog from './CloneProjectDialog.svelte';
  import NewFolderDialog from './NewFolderDialog.svelte';
</script>

<NewFolderDialog />
<CloneProjectDialog />
<AddedProjectDialog />
