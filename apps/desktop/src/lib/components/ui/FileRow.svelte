<script lang="ts">
  // A changed file: Git's letter, its type's icon, its name and folder, the lines it gained and lost,
  // and one action.
  // Its button is named by what it shows. In a list whose rows are selected (`grid`) the row is a
  // grid's `row` that says whether it is selected and carries the full name, and the button and the
  // action each stand in a `gridcell`: a list box's option cannot hold buttons.
  import { cn } from '$lib/utils';
  import { FileTypeIcon } from './icons';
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
    grid = false,
    label,
    tab,
    action,
    onclick,
    class: className,
    ...rest
  }: FileRowProps = $props();
</script>

{#snippet open()}
  <Pressable
    inset
    tabindex={tab}
    aria-current={!grid && selected ? 'true' : undefined}
    class={[
      'flex h-full min-w-0 flex-1 items-center gap-2.5 rounded-sm pl-[13px] text-left',
      // Before an action the counts keep clear of the focus ring, which is drawn inside the button.
      action ? 'pr-1' : 'pr-3.5',
    ]}
    {onclick}
  >
    <StatusLetter {status} {from} to={name} />
    <FileTypeIcon {name} />
    <span class="flex min-w-0 flex-1 items-baseline gap-[7px]">
      <!-- The folder takes only what the name leaves: it gives way first, the name once it is gone. -->
      <span class="min-w-0 flex-[0_1_auto] truncate" use:fullText>{name}</span>
      {#if path}<span class="min-w-0 flex-[1_1_0%] truncate text-label text-muted" use:fullText>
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
{/snippet}

{#snippet act(a: NonNullable<FileRowProps['action']>)}
  <IconButton
    label={a.label}
    icon={a.icon}
    iconSize={15}
    tabindex={tab}
    busy={a.busy}
    why={a.why}
    onclick={a.onclick}
  />
{/snippet}

<div
  class={cn(
    'flex h-[38px] min-w-0 items-center',
    action && 'pr-1',
    selected ? 'bg-selected' : 'hover:bg-hover',
    className,
  )}
  {...rest}
  {...grid ? { role: 'row', 'aria-selected': selected, 'aria-label': label } : {}}
>
  {#if grid}
    <div role="gridcell" class="flex h-full min-w-0 flex-1">{@render open()}</div>
    {#if action}<div role="gridcell" class="flex shrink-0">{@render act(action)}</div>{/if}
  {:else}
    {@render open()}
    {#if action}{@render act(action)}{/if}
  {/if}
</div>
