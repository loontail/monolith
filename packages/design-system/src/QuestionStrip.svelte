<script lang="ts">
  // A question of a page in a strip. It takes no focus and answers nothing by itself: Esc and Enter
  // outside its buttons do nothing. A "yes" counts once it was on screen for `settleMs` and is a
  // single click of the user (`gate.takes(event)`), a "no" at once. One strip is one question: the
  // next one is another strip (`{#key}`), so its "yes" settles again.
  import { i18n } from '$lib/i18n/index.svelte';
  import { untrack } from 'svelte';
  import { Gate } from './base/gate.svelte';
  import Checkbox from './Checkbox.svelte';
  import Strip from './Strip.svelte';
  import type { QuestionStripProps } from './types';

  let {
    remember = $bindable(),
    settleMs = 500,
    progress = null,
    actions,
    children,
    ...rest
  }: QuestionStripProps = $props();

  const t = i18n.t;
  const gate = new Gate(untrack(() => settleMs));

  $effect(() => {
    gate.show();
    return () => gate.hide();
  });
</script>

<Strip role="alertdialog" {...rest}>
  {@render children()}
  {#snippet actions()}
    {@render buttons()}
  {/snippet}
</Strip>
{#snippet buttons()}
  {#if remember !== undefined}
    <Checkbox size="sm" bind:checked={remember} class="mr-1.5 text-muted">{t('ui.remember')}</Checkbox>
  {/if}
  {@render actions(gate)}
  {#if progress !== null}
    <span
      class="absolute bottom-0 left-0 h-px bg-fg"
      style="width: {Math.min(1, Math.max(0, progress)) * 100}%"
      aria-hidden="true"
    ></span>
  {/if}
{/snippet}
