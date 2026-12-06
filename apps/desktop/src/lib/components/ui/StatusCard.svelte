<script lang="ts">
  // A card that floats in a corner of a view and says what runs there or how it ended: its mark (a
  // spinner while it runs), a line, quieter words with a figure at their end, a bar, small buttons
  // under the words, and a mark at its corner that closes it or stops what runs. Who shows it places
  // it and decides how long it stays; among the notices it has their look (`notice`).
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import IconButton from './IconButton.svelte';
  import { X } from './icons';
  import Spinner from './Spinner.svelte';
  import { toneText } from './tone';
  import type { StatusCardProps } from './types';

  let {
    icon: Icon,
    tone = 'fg',
    role = 'status',
    title,
    children,
    figure,
    progress = null,
    progressLabel,
    actions,
    onclose,
    closeLabel,
    closeOff = false,
    notice = false,
    ground = false,
    class: className,
    ...rest
  }: StatusCardProps = $props();

  const t = i18n.t;
  const id = $props.id();

  let percent = $derived(
    progress === null || !Number.isFinite(progress) ? null : Math.min(100, Math.max(0, progress)),
  );
</script>

<div
  {role}
  aria-labelledby="{id}-title"
  aria-describedby={children ? `${id}-words` : undefined}
  class={cn(
    'flex min-w-0 flex-col gap-2.5 border py-3 pr-2.5 pl-3.5 text-base shadow-float glass:py-[13px] glass:pr-[11px] glass:pl-[15px]',
    ground ? 'border-line surface-ground' : 'border-line-strong surface-card',
    // Under glass one that floats over a view (the graph, the tree) is a floating plate of the
    // denser frost, so what moves under it never smudges its words; one among the notices is a
    // toast as they are (NoticeCard): the light frost, 10 round, in the side bar's tone there.
    notice
      ? ['rounded-pop corner-pop nested-1 frost', ground && 'glass:[--frost:var(--frost-ground)]']
      : 'rounded-lg corner-lg nested-2 frost-plate',
    // Its cross in the top corner stays out of the foot's (8 + 26 + 14): one line is no shorter.
    onclose && !notice && 'min-h-12',
    className,
  )}
  {...rest}
>
  <div class="flex min-w-0 items-start gap-2.5">
    {#if Icon}
      <Icon size={16} class={cn('mt-px shrink-0', toneText[tone])} />
    {:else}
      <!-- What runs: the spinner in the place of the mark, on the line of the title. -->
      <span class="grid size-[18px] shrink-0 place-items-center pt-px"><Spinner size={16} /></span>
    {/if}
    <div class="grid min-w-0 flex-1 gap-0.5 leading-[1.45]">
      <span id="{id}-title" class="wrap-anywhere">{title}</span>
      {#if children || figure}
        <span id="{id}-words" class="flex min-w-0 items-baseline gap-2 text-label text-muted">
          <span class="min-w-0 flex-1 wrap-anywhere">{@render children?.()}</span>
          <!-- Beside a bar the figure is the bar's value, which a screen reader has from it. -->
          {#if figure}<span class="shrink-0 tabular-nums" aria-hidden={percent === null ? undefined : 'true'}>
              {figure}
            </span>{/if}
        </span>
      {/if}
    </div>
    {#if onclose}
      <!-- A cross that closes says so itself; one that does something else (Cancel) says what. It
           stands in the card's corner, 8 px from its top as from its end into its 14; among the
           notices 4 px into its 10, as a toast's cross does, over theirs: the card's radius less
           that (`nested-*`). -->
      <IconButton
        label={closeLabel ?? t('ui.close')}
        icon={X}
        size="sm"
        tip={closeLabel ? 'top' : false}
        corner="nested"
        class={notice ? '-mt-[9px] -mb-[5px] -mr-[7px]' : '-my-[5px] -mr-[3px]'}
        disabled={closeOff}
        onclick={onclose}
      />
    {/if}
  </div>
  {#if actions}
    <div class="flex min-w-0 flex-wrap items-center gap-2 pl-7">{@render actions()}</div>
  {/if}
  {#if percent !== null}
    <span
      role="progressbar"
      aria-label={progressLabel ?? title}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(percent)}
      class="bar block h-1 overflow-hidden bg-selected"
    >
      <span class="block h-full bg-muted" style:width="{percent}%"></span>
    </span>
  {/if}
</div>

<style>
  .bar {
    border-radius: 2px;
  }
  @media (forced-colors: active) {
    .bar {
      outline: 1px solid CanvasText;
    }
  }
</style>
