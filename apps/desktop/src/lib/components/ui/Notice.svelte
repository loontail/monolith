<script lang="ts">
  // One line of fact inside a column ("Limit reached until 21:00").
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
  class={cn(
    'flex min-w-0 items-center gap-[11px] rounded-md border border-line surface-card py-2.5 pr-2.5 pl-3.5',
    className,
  )}
  {...rest}
>
  <Icon size={17} class={cn('shrink-0', toneText[tone])} />
  <span class="min-w-0 flex-1 wrap-anywhere">{@render children()}</span>
  {#if action}
    <Button variant="ghost" size="sm" busy={action.busy} onclick={action.onclick}>{action.label}</Button>
  {/if}
  {@render actions?.()}
  {#if onclose}<IconButton label={t('ui.close')} icon={X} size="sm" onclick={onclose} />{/if}
</div>
