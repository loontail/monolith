<script lang="ts">
  // Test-only: the menu of a commit of the graph, on a right click on the box.
  import { ContextMenu } from '@monolith/design-system';
  import type { RepoState } from '$lib/git/repo.svelte';
  import CommitMenu from '../CommitMenu.svelte';

  let { projectId, repo, id }: { projectId: string; repo: RepoState; id: string } = $props();
</script>

<ContextMenu.Root>
  <ContextMenu.Trigger>
    {#snippet child({ props })}<div {...props} id="box">box</div>{/snippet}
  </ContextMenu.Trigger>
  <ContextMenu.Content label="Commit">
    <CommitMenu {projectId} {repo} {id} />
  </ContextMenu.Content>
</ContextMenu.Root>
