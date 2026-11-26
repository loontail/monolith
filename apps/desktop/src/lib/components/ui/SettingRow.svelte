<script lang="ts">
  // A label and its control (design-system.md 2.10). The label names the control; a second line
  // stands only where the control is unclear without it, or to say why it was not saved.
  import { cn } from '$lib/utils';
  import { setRowLabel } from './around';
  import RowFrame from './RowFrame.svelte';
  import { fullText } from './text';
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
    disabled = false,
    tight = false,
    class: className,
    children,
    ...rest
  }: SettingRowProps = $props();

  const id = $props.id();
  // What went wrong is read whole: it wraps where a name would be cut.
  let name = $derived(
    cn(
      tone === 'error' ? 'wrap-anywhere' : 'truncate',
      mono && 'mono',
      toneText[tone],
      struck && 'line-through',
    ),
  );

  setRowLabel({
    labelledby: `${id}-label`,
    get describedby() {
      return detail ? `${id}-detail` : undefined;
    },
  });
</script>

<RowFrame {disabled} class={cn('flex min-w-0 items-center gap-[13px] px-3.5 py-[11px]', className)} {...rest}>
  {#if leading}
    <span class="flex shrink-0">{@render leading()}</span>
  {:else if Icon}
    <Icon size={16} class="shrink-0" />
  {/if}
  <span class={cn('grid min-w-0 flex-1', tight && 'leading-[1.4]')}>
    {#if tip}
      <Tip text={tip} lines>
        {#snippet children({ props })}
          <span {...props} id="{id}-label" class={name}>{label}</span>
        {/snippet}
      </Tip>
    {:else}
      <span id="{id}-label" class={name} use:fullText>{label}</span>
    {/if}
    {#if detail}
      <!-- Why it was not done is read out when it comes. -->
      <span
        id="{id}-detail"
        role={detailTone === 'error' ? 'alert' : undefined}
        class={cn('min-w-0 text-label wrap-anywhere', tight && 'leading-[1.4]', toneText[detailTone])}
      >
        {#if typeof detail === 'string'}{detail}{:else}{@render detail()}{/if}
      </span>
    {/if}
  </span>
  {#if value !== undefined}
    <span class="max-w-[50%] min-w-0 shrink-0 truncate text-muted" use:fullText>{value}</span>
  {/if}
  {@render children?.()}
</RowFrame>
