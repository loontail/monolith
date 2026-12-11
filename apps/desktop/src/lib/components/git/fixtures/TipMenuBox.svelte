<script lang="ts">
  // Test-only: the menu of a name at a commit of the graph, on a right click on the box.
  import { ContextMenu } from '@monolith/design-system';
  import type { Tip } from '$lib/git/api';
  import type { RepoState } from '$lib/git/repo.svelte';
  import TipMenu from '../TipMenu.svelte';

  let { projectId, repo, tip, at }: { projectId: string; repo: RepoState; tip: Tip; at: string } = $props();
</script>

<ContextMenu.Root>
  <ContextMenu.Trigger>
    {#snippet child({ props })}<div {...props} id="box">box</div>{/snippet}
  </ContextMenu.Trigger>
  <ContextMenu.Content label="Names">
    <TipMenu {projectId} {repo} {tip} {at} />
  </ContextMenu.Content>
</ContextMenu.Root>
