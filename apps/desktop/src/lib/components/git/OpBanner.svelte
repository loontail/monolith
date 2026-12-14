<script lang="ts">
  // What a checkout is in the middle of, at the top of its commit panel: the merge, rebase, pick,
  // revert, patches or bisect, the commit it stopped at, the files still in conflict, and the ways
  // out: Abort (Stop of a bisect), and Skip of a rebase's step or of a pick or revert with more
  // commits after it. What finishes it is the commit button's.
  import { Button, CutText, Notice } from '@monolith/design-system';
  import { GitMerge } from '@monolith/design-system/icons';
  import { visibleText } from '@monolith/design-system/visibleText';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { conflictsText, opSubject, opTitle } from '$lib/git/words';
  import { i18n } from '$lib/i18n/index.svelte';

  /** `class`: where it stands in what holds it (on a panel's 16 px line among sections). */
  let { repo, class: className }: { repo: RepoState; class?: string } = $props();
  const t = i18n.t;

  let op = $derived(repo.detail?.op ?? null);
  let left = $derived(repo.groups.conflicts.length);
  let subject = $derived(op ? opSubject(op) : null);
  let skips = $derived(
    op !== null &&
      (op.kind === 'rebase' || ((op.kind === 'cherryPick' || op.kind === 'revert') && op.remaining > 1)),
  );
  let off = $derived(repo.busy('index'));
  /** What can stop on conflicts says how they stand; a bisect has none. */
  let resolves = $derived(op !== null && op.kind !== 'bisect');
</script>

{#if op}
  <Notice
    icon={GitMerge}
    tone={left > 0 ? 'attention' : 'info'}
    data-git-banner={op.kind}
    data-git-banner-left={left}
    class={className}
  >
    <span class="block font-semibold">{opTitle(op, repo.head?.label ?? '')}</span>
    {#if subject || resolves}
      <span class="mt-0.5 flex min-w-0 flex-wrap gap-x-1.5 text-label">
        {#if subject}<CutText text="“{visibleText(subject)}”" tip class="text-muted" />{/if}
        {#if resolves}
          <span class={left > 0 ? 'text-error' : 'text-muted'} data-git-banner-files>
            {conflictsText(left)}
          </span>
        {/if}
      </span>
    {/if}
    {#snippet actions()}
      {#if skips}
        <Button variant="ghost" size="sm" disabled={off} onclick={() => void repo.act({ op: 'skip' })}>
          {t('git.strip.skip')}
        </Button>
      {/if}
      <Button variant="ghost" size="sm" disabled={off} onclick={() => void repo.act({ op: 'abort' })}>
        {op.kind === 'bisect' ? t('git.strip.stop') : t('git.strip.abort')}
      </Button>
    {/snippet}
  </Notice>
{/if}
