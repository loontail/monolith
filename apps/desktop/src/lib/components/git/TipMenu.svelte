<script lang="ts">
  // The menu of a name at a commit of the graph: that of its row among the refs. A branch checked
  // out in another worktree has that worktree's first, and its own as a submenu.
  import { ContextMenu } from '$lib/components/ui';
  import { visibleText } from '$lib/cards/visibleText';
  import type { Tip } from '$lib/git/api';
  import { rowOfTip, worktreeName, worktreeOfTip, type RefRow } from '$lib/git/refs';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import RefMenu from './RefMenu.svelte';

  /** `at`: the commit of the row. */
  let { projectId, repo, tip, at }: { projectId: string; repo: RepoState; tip: Tip; at: string } = $props();
  const t = i18n.t;

  let row = $derived(rowOfTip(tip, repo.refs));
  let worktree = $derived.by((): RefRow | null => {
    const w = worktreeOfTip(tip, repo.refs?.worktrees ?? []);
    return w ? { kind: 'worktree', key: `worktree ${w.path}`, label: worktreeName(w), worktree: w } : null;
  });
</script>

{#if worktree}
  <RefMenu {projectId} {repo} row={worktree} {at} />
  {#if row}
    {@const name = t('git.refs.branch', { name: visibleText(row.label) })}
    <ContextMenu.Divider />
    <ContextMenu.Sub>
      <ContextMenu.SubTrigger>{name}</ContextMenu.SubTrigger>
      <ContextMenu.SubContent label={name}>
        <RefMenu {projectId} {repo} {row} {at} />
      </ContextMenu.SubContent>
    </ContextMenu.Sub>
  {/if}
{:else if row}
  <RefMenu {projectId} {repo} {row} {at} />
{/if}
