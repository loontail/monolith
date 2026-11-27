<script lang="ts">
  // Tests only: the file view of the checkout the project's Git tab shows, as the tab has it, so
  // that picking another checkout closes it.
  import { git } from '$lib/git';
  import CentreFile from './CentreFile.svelte';

  let { projectId }: { projectId: string } = $props();
  let view = $derived(git.view(projectId, 'tab'));
  let repo = $derived(view ? git.repo(view.id) : undefined);
</script>

{#if repo?.centre}
  <CentreFile {projectId} {repo} centre={repo.centre} onclose={() => {}} />
{/if}
