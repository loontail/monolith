<script lang="ts">
  // A line of fact under a header, over its content, with what can be done about it. Where it is
  // narrow the buttons go to a line of their own, so the words keep theirs.
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from './base/utils';
  import IconButton from './IconButton.svelte';
  import { X } from './icons';
  import { toneText } from './tone';
  import type { StripProps } from './types';

  let {
    icon: Icon,
    tone = 'fg',
    role = 'status',
    actions,
    onclose,
    closeLabel,
    band = false,
    class: className,
    children,
    ...rest
  }: StripProps = $props();

  const t = i18n.t;
  const id = $props.id();
</script>

<div
  {role}
  aria-labelledby={role === 'alertdialog' ? `${id}-text` : undefined}
  class={cn(
    'relative flex min-h-12 min-w-0 shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-line py-2 ps-glyph',
    // A band is an island's (the window's problems): a line only between two of them. Its close is
    // the 32 px one, 8 from the band's top, foot and end alike, in the island's corner its radius
    // less those 8: one curve with the island's.
    band ? 'surface-ground pe-2 nested-2 last:border-b-0' : 'surface-card pe-3',
    className,
  )}
  {...rest}
>
  <div class="flex min-w-0 flex-1 basis-[17em] items-center gap-icon">
    <Icon size={16} class={cn('shrink-0', toneText[tone])} />
    <div id="{id}-text" class="flex min-w-0 flex-1 flex-wrap gap-x-2.5 gap-y-px leading-note wrap-anywhere">
      {@render children()}
    </div>
  </div>
  {#if actions || onclose}
    <div class="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-2">
      {@render actions?.()}
      <!-- A cross that closes says so itself: no tooltip. -->
      {#if onclose}<IconButton
          label={t('ui.close')}
          aria-label={closeLabel ?? t('ui.close')}
          icon={X}
          size={band ? 'lg' : 'md'}
          corner={band ? 'nested' : undefined}
          tip={false}
          onclick={onclose}
        />{/if}
    </div>
  {/if}
</div>
