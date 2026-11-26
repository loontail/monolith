<script lang="ts">
  // A changed file: Git's letter, its name and folder, the lines it gained and lost, and one action.
  import { cn } from '$lib/utils';
  import IconButton from './IconButton.svelte';
  import Pressable from './Pressable.svelte';
  import StatusLetter from './StatusLetter.svelte';
  import { fullText } from './text';
  import type { FileRowProps } from './types';

  let {
    status,
    from,
    name,
    path,
    added,
    removed,
    binary = false,
    selected = false,
    label,
    tab,
    action,
    onclick,
    class: className,
    ...rest
  }: FileRowProps = $props();
</script>

<div
  class={cn(
    'flex h-[38px] min-w-0 items-center gap-1',
    action && 'pr-1',
    selected ? 'bg-selected' : 'hover:bg-hover',
    className,
  )}
  {...rest}
>
  <Pressable
    inset
    tabindex={tab}
    aria-label={label}
    aria-current={selected ? 'true' : undefined}
    class={[
      'flex h-full min-w-0 flex-1 items-center gap-2.5 rounded-sm pl-[13px] text-left',
      !action && 'pr-3.5',
    ]}
    {onclick}
  >
    <StatusLetter {status} {from} to={name} />
    <span class="flex min-w-0 flex-1 items-baseline gap-[7px]">
      <!-- The folder gives way before the name does. -->
      <span class="min-w-0 truncate" use:fullText>{name}</span>
      {#if path}<span class="min-w-0 shrink-[999] truncate text-label text-muted" use:fullText>
          {path}
        </span>{/if}
    </span>
    {#if !binary && (added || removed)}
      <span class="shrink-0 text-label whitespace-nowrap tabular-nums">
        {#if added}<span class="text-ok">+{added}</span>{/if}
        {#if removed}<span class="text-error">−{removed}</span>{/if}
      </span>
    {/if}
  </Pressable>
  {#if action}
    <IconButton
      label={action.label}
      icon={action.icon}
      iconSize={15}
      tabindex={tab}
      busy={action.busy}
      why={action.why}
      onclick={action.onclick}
    />
  {/if}
</div>
