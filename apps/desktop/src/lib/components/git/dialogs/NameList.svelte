<script lang="ts">
  // A few files or commits in a dialog, and that there are more (docs/design/redesign/git.md 2.9).
  import { CardList, fullText } from '$lib/components/ui';
  import { visibleText } from '$lib/cards/visibleText';
  import { i18n } from '$lib/i18n/index.svelte';

  interface Props {
    names: readonly string[];
    /** So many at most. */
    most: number;
    /** There are more than `names`. */
    more?: boolean;
    /** What is lost. */
    danger?: boolean;
  }

  let { names, most, more = false, danger = false }: Props = $props();
  const t = i18n.t;

  let shown = $derived(names.slice(0, most));
</script>

<CardList>
  {#each shown as name, i (i)}
    <div class={['px-[13px] py-2 text-row', danger && 'text-error']}>
      <span class="block truncate select-text" use:fullText>{visibleText(name)}</span>
    </div>
  {/each}
  {#if more || names.length > most}
    <div class="px-[13px] py-2 text-row text-muted">{t('git.dialog.andMore')}</div>
  {/if}
</CardList>
