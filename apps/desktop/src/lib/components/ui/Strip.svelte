<script lang="ts">
  // A line of fact under a header, over its content, with what can be done about it. Where it is
  // narrow the buttons go to a line of their own, so the words keep theirs.
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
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
    'relative flex min-h-12 min-w-0 shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-line py-2 pr-3 pl-[18px]',
    // A band is an island's (the window's problems): a line only between two of them.
    band ? 'surface-ground last:border-b-0' : 'surface-card',
    className,
  )}
  {...rest}
>
  <div class="flex min-w-0 flex-1 basis-[230px] items-center gap-3">
    <Icon size={16} class={cn('shrink-0', toneText[tone])} />
    <div id="{id}-text" class="flex min-w-0 flex-1 flex-wrap gap-x-2.5 gap-y-px leading-[1.45] wrap-anywhere">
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
          tip={false}
          onclick={onclose}
        />{/if}
    </div>
  {/if}
</div>
