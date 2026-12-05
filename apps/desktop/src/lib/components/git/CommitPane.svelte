<script lang="ts">
  // Git's Commit details in the right column: what the graph of the Git tab on screen selects (a
  // commit, several or a stash) under its own head, the checkout the tab shows, the one before while
  // another is read.
  import { git } from '$lib/git';
  import { OnScreen } from '$lib/git/onScreen.svelte';
  import type { PanelContext } from '../shell/registry';
  import CommitColumn from './CommitColumn.svelte';

  let { context }: { context: PanelContext } = $props();

  let projectId = $derived(context.projectId ?? '');
  const onScreen = new OnScreen(() => git.shown(projectId, 'tab'), 'tab');
  let repo = $derived(onScreen.repo);
</script>

{#if repo}
  <CommitColumn {projectId} {repo} />
{/if}
