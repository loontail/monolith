<script lang="ts">
  // The git operations a shell call made (W3-06b; ide §8.1, `gitOperation`): a commit with
  // its short sha and branch, a push, a branch created or switched, a pull request (its page
  // through the confirm dialog). Display only: no chip runs anything.
  import GitBranch from '@lucide/svelte/icons/git-branch';
  import GitCommitHorizontal from '@lucide/svelte/icons/git-commit-horizontal';
  import GitPullRequest from '@lucide/svelte/icons/git-pull-request';
  import Upload from '@lucide/svelte/icons/upload';
  import type { GitChip } from '$lib/chat/cards';
  import { i18n } from '$lib/i18n/index.svelte';
  import { links as linkDialog } from '$lib/stores';

  let { chips }: { chips: GitChip[] } = $props();
  const t = i18n.t;
  const chip =
    'inline-flex h-[18px] shrink-0 items-center gap-1 self-center rounded-full border border-border px-1.5 text-[11px] text-muted-foreground';
</script>

{#each chips as c, i (i)}
  {#if c.kind === 'commit'}
    <span
      class={chip}
      data-git-chip="commit"
      title={c.branch ? t('toolCard.git.commitOn', { sha: c.sha, branch: c.branch }) : c.sha}
    >
      <GitCommitHorizontal class="size-3" /><span class="font-mono">{c.sha}</span>{#if c.amend}<span
          class="text-faint"
        >
          {t('toolCard.git.amended')}
        </span>{/if}{#if c.branch}<span class="text-faint">{c.branch}</span>{/if}
    </span>
  {:else if c.kind === 'push'}
    <span class={chip} data-git-chip="push">
      <Upload class="size-3" />{c.branch
        ? t('toolCard.git.pushedTo', { branch: c.branch })
        : t('toolCard.git.pushed')}
    </span>
  {:else if c.kind === 'branch'}
    <span class={chip} data-git-chip="branch">
      <GitBranch class="size-3" />{c.ref}{#if c.action}<span class="text-faint">{c.action}</span>{/if}
    </span>
  {:else if c.url}
    <button
      type="button"
      class="{chip} hover:text-foreground"
      data-git-chip="pr"
      title={c.url}
      onclick={(e) => {
        e.stopPropagation();
        if (c.url) linkDialog.request(c.url);
      }}
    >
      <GitPullRequest class="size-3" />{c.number !== null
        ? `#${c.number}`
        : t('toolCard.git.pr')}{#if c.action}<span class="text-faint">{c.action}</span>{/if}
    </button>
  {:else}
    <span class={chip} data-git-chip="pr">
      <GitPullRequest class="size-3" />{c.number !== null ? `#${c.number}` : t('toolCard.git.pr')}
    </span>
  {/if}
{/each}
