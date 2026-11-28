<script lang="ts">
  // The git operations a command made (`gitOperation`): a commit with its short hash, a push,
  // a branch created or switched, a pull request (its page through the link dialog). Display only: no
  // chip runs anything.
  import { Pressable, Tip } from '$lib/components/ui';
  import { ArrowUpFromLine, Branch, GitCommitHorizontal, GitPullRequest } from '$lib/components/ui/icons';
  import type { GitChip } from '$lib/chat/cards';
  import { i18n } from '$lib/i18n/index.svelte';
  import { links as linkDialog } from '$lib/stores';
  import VisibleText from '../../../cards/VisibleText.svelte';

  let { chips }: { chips: GitChip[] } = $props();
  const t = i18n.t;

  const chip =
    'relative inline-flex h-[22px] max-w-40 shrink-0 items-center gap-1 rounded-sm bg-selected px-1.5 text-label text-muted';
  const icon = {
    commit: GitCommitHorizontal,
    push: ArrowUpFromLine,
    branch: Branch,
    pr: GitPullRequest,
  } as const;

  function says(c: GitChip): string {
    if (c.kind === 'commit') return c.sha;
    if (c.kind === 'push') return c.branch ?? t('work.git.pushed');
    if (c.kind === 'branch') return c.ref;
    return c.number !== null ? `#${c.number}` : t('work.git.pr');
  }

  function tip(c: GitChip): string {
    if (c.kind === 'commit')
      return t(c.amend ? 'work.git.amended' : 'work.git.committed', { branch: c.branch ?? '' }).trim();
    if (c.kind === 'push') return c.branch ? t('work.git.pushedTo', { branch: c.branch }) : '';
    if (c.kind === 'branch') return c.action ?? '';
    return c.url ?? '';
  }
</script>

{#each chips as c, i (i)}
  {@const Icon = icon[c.kind]}
  {#snippet content()}
    <Icon size={14} class="shrink-0" />
    <span class={['truncate', c.kind === 'commit' && 'font-mono text-caption']}>
      <VisibleText text={says(c)} />
    </span>
  {/snippet}
  {#if c.kind === 'pr' && c.url}
    {@const url = c.url}
    <Tip text={url}>
      {#snippet children({ props })}
        <Pressable
          {...props}
          class="{chip} over:text-fg"
          onclick={() => linkDialog.request(url)}
          data-git-chip="pr"
        >
          {@render content()}
        </Pressable>
      {/snippet}
    </Tip>
  {:else}
    <Tip text={tip(c)} off={tip(c) === ''}>
      {#snippet children({ props })}
        <span {...props} class={chip} data-git-chip={c.kind}>{@render content()}</span>
      {/snippet}
    </Tip>
  {/if}
{/each}
