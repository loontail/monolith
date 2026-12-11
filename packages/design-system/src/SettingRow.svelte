<script lang="ts">
  // A label and its control. The label names the control; a second line
  // stands only where the control is unclear without it, or to say why it was not saved.
  import { cn } from './base/utils';
  import { setRowLabel } from './around';
  import CutText from './CutText.svelte';
  import RowFrame from './RowFrame.svelte';
  import Tip from './Tip.svelte';
  import { toneText } from './tone';
  import type { SettingRowProps } from './types';

  let {
    label,
    tip,
    tone = 'fg',
    struck = false,
    detail,
    detailTone = 'muted',
    icon: Icon,
    leading,
    value,
    mono = false,
    path = false,
    disabled = false,
    tight = false,
    class: className,
    children,
    ...rest
  }: SettingRowProps = $props();

  const id = $props.id();
  // What went wrong is read whole: it wraps where a name would be cut.
  let name = $derived(cn(mono && 'mono', toneText[tone], struck && 'line-through'));
  /** The label is cut: its tooltip says it whole before what it says of it. */
  let cut = $state(false);
  /** A path gives way at its start, where it says least. */
  let at = $derived<'start' | 'end'>(path ? 'start' : 'end');

  setRowLabel({
    labelledby: `${id}-label`,
    get describedby() {
      return detail ? `${id}-detail` : undefined;
    },
  });
</script>

<!-- On whole pixels. One line is 40 px high whatever stands at its end (up to 30), 41 with the line
     over it in a card; with a second line 56 (57 with the line over it), its lines in its middle. Its
     words 14 px in. The controls at its end are 24 high (`inSettingRow`), so the last stands in the
     card's corner, as far from its edge as from the row's top and foot: 8, as far in as the card is
     round; a switch, 20 high, 10. -->
<RowFrame
  {disabled}
  class={cn(
    'flex min-w-0 items-center gap-3 px-card',
    'has-[>[data-row-control]:last-child]:pr-2 has-[>:last-child>[data-row-control]:last-child]:pr-2',
    'has-[>[role=switch]:last-child]:pr-2.5 has-[>:last-child>[role=switch]:last-child]:pr-2.5',
    detail
      ? 'min-h-row-card-2 py-card-y [[data-card]>*+&]:min-h-[calc(var(--space-row-card-2)+1px)]'
      : 'min-h-row-setting py-1 [[data-card]>*+&]:min-h-[calc(var(--space-row-setting)+1px)]',
    className,
  )}
  {...rest}
>
  {#if leading}
    <span class="flex shrink-0">{@render leading()}</span>
  {:else if Icon}
    <Icon size={16} class="shrink-0" />
  {/if}
  <span class={cn('grid min-w-0 flex-1', tight ? 'leading-line' : 'leading-name')}>
    {#if tip}
      <Tip text={cut ? `${label}\n${tip}` : tip} lines>
        {#snippet children({ props })}
          {#if tone === 'error'}
            <span {...props} id="{id}-label" class={cn(name, 'wrap-anywhere')}>{label}</span>
          {:else}
            <CutText {...props} id="{id}-label" text={label} {at} bind:cut class={name} />
          {/if}
        {/snippet}
      </Tip>
    {:else if tone === 'error'}
      <span id="{id}-label" class={cn(name, 'wrap-anywhere')}>{label}</span>
    {:else}
      <CutText id="{id}-label" text={label} {at} tip class={name} />
    {/if}
    {#if detail}
      <!-- Why it was not done is read out when it comes. -->
      <span
        id="{id}-detail"
        role={detailTone === 'error' ? 'alert' : undefined}
        class={cn('min-w-0 text-label leading-line wrap-anywhere', toneText[detailTone])}
      >
        {#if typeof detail === 'string'}{detail}{:else}{@render detail()}{/if}
      </span>
    {/if}
  </span>
  {#if value !== undefined}
    <CutText text={value} tip class="max-w-[50%] shrink-0 text-muted" />
  {/if}
  {@render children?.()}
</RowFrame>
