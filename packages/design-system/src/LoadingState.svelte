<script lang="ts" module>
  /** A wait shorter than this shows nothing, ms: what comes at once never flashes a spinner. */
  export const LATE_MS = 200;
</script>

<script lang="ts">
  // Something is on its way: a spinner, and no more. In a page, a tab, a panel, a column or a dialog
  // it stands in the middle of the room it stands for (`page`, `panel`; over what stands there with
  // `absolute inset-0`); in a row or a line in its middle, or at its start before words (`row`).
  // Where it stands says what comes, so it says nothing; `text` is for the rare wait whose reason
  // that room does not tell. A screen reader hears "Loading" all the same. It comes after `LATE_MS`
  // (`after`: where what showed gave way to it, at once) and fades in; for a user who prefers less
  // motion it comes then without the fade.
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from './base/utils';
  import CutText from './CutText.svelte';
  import Spinner from './Spinner.svelte';
  import type { LoadingStateProps } from './types';

  let {
    scale = 'panel',
    text,
    live = true,
    after = LATE_MS,
    class: className,
    ...rest
  }: LoadingStateProps = $props();
  const t = i18n.t;

  let row = $derived(scale === 'row');
</script>

<div
  {...rest}
  role={live ? 'status' : undefined}
  data-state-view="loading"
  data-loading={scale}
  style:--late="{after}ms"
  class={cn(
    row
      ? 'flex min-w-0 items-center text-muted in-data-card:min-h-row-card in-data-card:px-[var(--row-x,var(--space-card-in))]'
      : 'flex min-h-12 min-w-0 flex-1 flex-col items-center justify-center-safe self-stretch p-4 text-center text-muted',
    // Alone, the spinner stands in the middle of its line too.
    row && text === undefined && 'justify-center',
    className,
  )}
>
  <span class={cn('late flex max-w-full min-w-0 items-center', row ? 'gap-icon' : 'flex-col gap-3')}>
    <Spinner size={row ? 12 : 16} />
    {#if text === undefined}
      <span class="sr-only">{t('ui.loading')}</span>
    {:else if typeof text === 'string' && row}
      <CutText {text} tip />
    {:else if typeof text === 'string'}
      <span class="max-w-state min-w-0 wrap-anywhere">{text}</span>
    {:else}
      <span class={cn('min-w-0', row ? 'truncate' : 'max-w-state wrap-anywhere')}>{@render text()}</span>
    {/if}
  </span>
</div>

<style>
  .late {
    animation: come var(--motion-wait) ease-out var(--late) both;
  }
  @keyframes come {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }
  /* A wait is no motion: it stays, the fade does not. */
  @media (prefers-reduced-motion: reduce) {
    .late {
      animation-duration: 1ms !important;
      animation-delay: var(--late) !important;
    }
  }
</style>
