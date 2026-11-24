<script lang="ts">
  // The branch of a worktree chat in the chat header (W2-11; header badge slot): the
  // git-branch glyph and `monolith/<name>`, marked when the worktree was removed. Reads only.
  import GitBranch from '@lucide/svelte/icons/git-branch';
  import { i18n } from '$lib/i18n/index.svelte';
  import { worktrees } from '$lib/stores';
  import { cn } from '$lib/utils';
  import type { HeaderProps } from '../chat/header/slots';

  let { chat, compact = false }: HeaderProps = $props();
  const t = i18n.t;
  let worktreeId = $derived(chat.session.worktreeId ?? null);
  $effect(() => {
    if (worktreeId) void worktrees.ensure();
  });
  let worktree = $derived(worktrees.get(worktreeId));
  let removed = $derived(!!worktree?.removedAt);
</script>

{#if worktree && compact}
  <!-- In the chat tab (W3-13 phase B): the glyph, the branch in the tooltip and the label. -->
  <span
    class={cn('grid size-4 shrink-0 place-items-center', removed ? 'text-faint' : 'text-muted-foreground')}
    title={removed ? `${worktree.branch} · ${t('worktree.badge.removed')}` : worktree.branch}
    role="img"
    aria-label={t('worktree.badge', { branch: worktree.branch })}
    data-worktree-badge={removed ? 'removed' : 'live'}
  >
    <GitBranch class="size-3" />
  </span>
{:else if worktree}
  <span
    class={cn(
      'flex h-7 max-w-[240px] min-w-0 items-center gap-1.5 rounded-full border border-border px-2.5 text-[12px]',
      removed ? 'text-faint' : 'text-body',
    )}
    title={worktree.path}
    aria-label={t('worktree.badge', { branch: worktree.branch })}
    data-worktree-badge={removed ? 'removed' : 'live'}
  >
    <GitBranch class="size-3.5 shrink-0" />
    <span class={cn('truncate font-mono', removed && 'line-through')}>{worktree.branch}</span>
    {#if removed}<span class="shrink-0">{t('worktree.badge.removed')}</span>{/if}
  </span>
{/if}
