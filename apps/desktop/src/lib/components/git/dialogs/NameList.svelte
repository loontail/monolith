<script lang="ts">
  // A few files or commits in a dialog, in a card, and that there are more. What a dialog would lose
  // is listed the same way: its button is the red in it.
  import { CardList, fullText } from '$lib/components/ui';
  import { File, GitCommitHorizontal } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { i18n } from '$lib/i18n/index.svelte';

  interface Props {
    names: readonly string[];
    /** So many at most. */
    most: number;
    /** There are more than `names`. */
    more?: boolean;
    /** What the names are. */
    of?: 'files' | 'commits';
  }

  let { names, most, more = false, of = 'files' }: Props = $props();
  const t = i18n.t;

  let shown = $derived(names.slice(0, most));
  let Icon = $derived(of === 'commits' ? GitCommitHorizontal : File);
</script>

<CardList>
  {#each shown as name, i (i)}
    <div class="flex min-h-9 min-w-0 items-center gap-2.5 px-3 py-1.5 text-row">
      <Icon size={16} class="shrink-0 text-faint" />
      <span class="block min-w-0 flex-1 truncate select-text" use:fullText>{visibleText(name)}</span>
    </div>
  {/each}
  {#if more || names.length > most}
    <div class="flex min-h-9 items-center px-3 py-1.5 text-row text-muted">{t('git.dialog.andMore')}</div>
  {/if}
</CardList>
