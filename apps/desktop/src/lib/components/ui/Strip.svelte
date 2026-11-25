<script lang="ts">
  // A line of fact under a header, over its content, with what can be done about it.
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
    'relative flex min-h-12 min-w-0 shrink-0 items-center gap-3 border-b border-line surface-card py-2 pr-3 pl-[18px]',
    className,
  )}
  {...rest}
>
  <Icon size={17} class={cn('shrink-0', toneText[tone])} />
  <div id="{id}-text" class="flex min-w-0 flex-1 flex-wrap gap-x-2.5 gap-y-px leading-[1.45] wrap-anywhere">
    {@render children()}
  </div>
  {#if actions}<div class="flex shrink-0 items-center gap-3">{@render actions()}</div>{/if}
  {#if onclose}<IconButton label={t('ui.close')} icon={X} onclick={onclose} />{/if}
</div>
