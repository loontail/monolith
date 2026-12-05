<script lang="ts">
  // One line of fact inside a column ("Limit reached until 21:00"). Where its buttons leave the words
  // no room they go to a line of their own.
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import Button from './Button.svelte';
  import IconButton from './IconButton.svelte';
  import { X } from './icons';
  import { toneText } from './tone';
  import type { NoticeProps } from './types';

  let {
    icon: Icon,
    tone = 'fg',
    action,
    actions,
    onclose,
    role = 'status',
    class: className,
    children,
    ...rest
  }: NoticeProps = $props();

  const t = i18n.t;
</script>

<div
  {role}
  data-notice
  class={cn(
    // Its icon 16 px in, its last button as far from the end as from the top and the foot, 12; under
    // glass its padding takes the border's pixel.
    'flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-2 rounded-md border border-line surface-card py-[11px] pr-[11px] pl-[15px] glass-card glass:py-3 glass:pr-3 glass:pl-4',
    className,
  )}
  {...rest}
>
  <div class="flex min-w-0 flex-1 basis-[180px] items-center gap-2.5">
    <Icon size={16} class={cn('shrink-0', toneText[tone])} />
    <!-- Lines of 20: on one line it is 44 high, on whole pixels. -->
    <span class="min-w-0 flex-1 leading-5 wrap-anywhere">{@render children()}</span>
  </div>
  {#if action || actions || onclose}
    <div class="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-2.5 gap-y-2">
      {#if action}
        <Button variant="ghost" size="sm" busy={action.busy} onclick={action.onclick}>{action.label}</Button>
      {/if}
      {@render actions?.()}
      {#if onclose}<IconButton label={t('ui.close')} icon={X} size="sm" tip={false} onclick={onclose} />{/if}
    </div>
  {/if}
</div>
