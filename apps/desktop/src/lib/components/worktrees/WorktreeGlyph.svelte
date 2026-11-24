<script lang="ts">
  // A worktree chat's branch glyph in the sidebar row (W2-11; ux-patterns 1.6): the chat stays
  // under its project, marked with the git-branch glyph; its title names the branch.
  import GitBranch from '@lucide/svelte/icons/git-branch';
  import { i18n } from '$lib/i18n/index.svelte';
  import { worktrees } from '$lib/stores';
  import { cn } from '$lib/utils';
  import type { ChatRowProps } from '../sidebar/slots';

  let { item }: ChatRowProps = $props();
  const t = i18n.t;
  let worktreeId = $derived(item.session.worktreeId ?? null);
  $effect(() => {
    if (worktreeId) void worktrees.ensure();
  });
  let worktree = $derived(worktrees.get(worktreeId));
  let label = $derived(
    worktree
      ? t(worktree.removedAt ? 'worktree.glyph.removed' : 'worktree.glyph', { branch: worktree.branch })
      : '',
  );
</script>

{#if worktreeId}
  <span class="flex shrink-0" title={label || undefined} data-worktree-glyph>
    <GitBranch
      class={cn('size-3 text-muted-foreground', worktree?.removedAt && 'text-faint')}
      aria-hidden="true"
    />
    {#if label}<span class="sr-only">{label}</span>{/if}
  </span>
{/if}
