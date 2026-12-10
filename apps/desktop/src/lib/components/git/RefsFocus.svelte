<script lang="ts">
  // The foot of the Filters popover while branches are in Solo or hidden in the graph: what filters
  // it and how to undo it, a row of the list's look under its own line. Its mark in the rows' column
  // for icons (Solo in ink, Hidden muted) and its word (what it does in its tooltip), each branch a
  // chip on the selected ground, no border, whose × takes it out, and Show all at its end. Chips that
  // do not fit go on to a second line; a long name is cut.
  import { Button, CutText, IconButton } from '$lib/components/ui';
  import { EyeOff, Focus, X } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { focusNameOf, withoutOf } from '$lib/git/solo';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';

  let { repo, class: className }: { repo: RepoState; class?: string } = $props();
  const t = i18n.t;

  let focus = $derived(repo.focus);
</script>

{#if focus}
  {@const solo = focus.mode === 'solo'}
  <!-- 8 under the line and over the popover's foot: its first line 32 high, as a row; Show all 3 from
       the end as from the top of that line. -->
  <div
    class={cn('-mb-0.5 flex shrink-0 items-start gap-2.5 pt-1 pr-[3px] pl-2 glass:-mb-px', className)}
    data-git-refs-focus={focus.mode}
  >
    <span
      class="flex h-8 shrink-0 items-center gap-2.5 text-base font-medium"
      data-tip={t(solo ? 'git.ref.focusSoloTip' : 'git.ref.focusHideTip')}
    >
      {#if solo}<Focus size={16} />{:else}<EyeOff size={16} class="text-muted" />{/if}
      {t(solo ? 'git.ref.focusSolo' : 'git.ref.focusHide')}
    </span>
    <span class="flex min-w-0 flex-1 flex-wrap items-center gap-1 py-1" data-git-refs-focus-names>
      {#each focus.names as name (name)}
        {@const words = visibleText(focusNameOf(name))}
        <span
          class="inline-flex h-6 max-w-[160px] min-w-0 items-center gap-0.5 rounded-sm bg-selected pr-0.5 pl-2 text-label"
          data-git-refs-focus-name={name}
        >
          <CutText text={words} tip class="min-w-0" />
          <IconButton
            icon={X}
            label={t('git.ref.focusOut', { name: words })}
            size="xs"
            corner="2xs"
            flat
            onclick={() => (repo.focus = withoutOf(repo.focus, name))}
          />
        </span>
      {/each}
    </span>
    <Button size="sm" variant="ghost" class="mt-[3px]" onclick={() => (repo.focus = null)} data-git-refs-all>
      {t('git.solo.showAll')}
    </Button>
  </div>
{/if}
