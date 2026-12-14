<script lang="ts">
  // The foot of the Filters popover while branches are in Solo or hidden in the graph: what filters
  // it and how to undo it, a row of the list's look under its own line. Its mark in the rows' column
  // for icons (Solo in ink, Hidden muted) and its word (what it does in its tooltip), each branch a
  // chip on the selected ground, no border, whose × takes it out, and Show all at its end. Chips that
  // do not fit go on to a second line; a long name is cut.
  import { Button, CutText, IconButton } from '@monolith/design-system';
  import { EyeOff, Focus, X } from '@monolith/design-system/icons';
  import { visibleText } from '@monolith/design-system/visibleText';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { focusNameOf, withoutOf } from '$lib/git/solo';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '@monolith/design-system/utils';

  let { repo, class: className }: { repo: RepoState; class?: string } = $props();
  const t = i18n.t;

  let focus = $derived(repo.focus);
</script>

{#if focus}
  {@const solo = focus.mode === 'solo'}
  <!-- 6 under the line and 8 over the popover's foot: its first line 30 high, as a row; Show all 2 from
       the end as from the top of that line. A chip 22 high, 6 round, its × 2 from its end and 1 from
       its top and foot, round in its corner by the chip's less those (`xs`). -->
  <div
    class={cn('flex shrink-0 items-start gap-icon pt-1.5 pr-0.5 pl-row-x', className)}
    data-git-refs-focus={focus.mode}
  >
    <span
      class="flex h-row shrink-0 items-center gap-icon text-base font-medium"
      data-tip={t(solo ? 'git.ref.focusSoloTip' : 'git.ref.focusHideTip')}
    >
      {#if solo}<Focus size={16} />{:else}<EyeOff size={16} class="text-muted" />{/if}
      {t(solo ? 'git.ref.focusSolo' : 'git.ref.focusHide')}
    </span>
    <span class="flex min-w-0 flex-1 flex-wrap items-center gap-1 py-1" data-git-refs-focus-names>
      {#each focus.names as name (name)}
        {@const words = visibleText(focusNameOf(name))}
        <span
          class="inline-flex h-chip max-w-name min-w-0 items-center gap-0.5 rounded-sm bg-selected pr-0.5 pl-2 text-label"
          data-git-refs-focus-name={name}
        >
          <CutText text={words} tip class="min-w-0" />
          <IconButton
            icon={X}
            label={t('git.ref.focusOut', { name: words })}
            size="xs"
            corner="xs"
            flat
            onclick={() => (repo.focus = withoutOf(repo.focus, name))}
          />
        </span>
      {/each}
    </span>
    <Button size="sm" variant="ghost" class="mt-0.5" onclick={() => (repo.focus = null)} data-git-refs-all>
      {t('git.solo.showAll')}
    </Button>
  </div>
{/if}
