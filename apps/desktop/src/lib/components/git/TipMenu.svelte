<script lang="ts">
  // The menu of a name at a commit of the graph: that of its row among the refs. A branch checked
  // out in another worktree has that worktree's, its own rows in it: one menu, nothing nested.
  import type { Tip } from '$lib/git/api';
  import { rowOfTip, worktreeName, worktreeOfTip, type RefRow } from '$lib/git/refs';
  import type { RepoState } from '$lib/git/repo.svelte';
  import RefMenu from './RefMenu.svelte';

  /** `at`: the commit of the row. */
  let { projectId, repo, tip, at }: { projectId: string; repo: RepoState; tip: Tip; at: string } = $props();

  let row = $derived(rowOfTip(tip, repo.refs));
  let worktree = $derived.by((): RefRow | null => {
    const w = worktreeOfTip(tip, repo.refs?.worktrees ?? []);
    return w ? { kind: 'worktree', key: `worktree ${w.path}`, label: worktreeName(w), worktree: w } : null;
  });
</script>

{#if worktree}
  <RefMenu {projectId} {repo} row={worktree} {at} local={row?.kind === 'local' ? row : null} />
{:else if row}
  <RefMenu {projectId} {repo} {row} {at} />
{/if}
