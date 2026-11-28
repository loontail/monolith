<script lang="ts">
  // A changed file: Git's letter, its name and folder, the lines it gained and lost, and one action;
  // an `extra` one before it shows on the row that is pointed at or holds the focus. Its
  // button is named by what it shows. In a list whose rows are selected (`grid`) the row is a grid's
  // `row` that says whether it is selected and carries the full name, and the button and the actions
  // each stand in a `gridcell`: a list box's option cannot hold buttons.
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
    grid = false,
    label,
    tab,
    action,
    extra,
    onclick,
    class: className,
    ...rest
  }: FileRowProps = $props();

  /**
   * The extra action takes its room only while the pointer is on the row or the row holds the focus
   * (Tab reaches it then): the counts stay at the end otherwise.
   */
  const revealed = (shown: 'flex' | 'inline-grid'): string =>
    shown === 'flex'
      ? 'hidden shrink-0 group-focus-within/row:flex group-hover/row:flex'
      : 'hidden shrink-0 group-focus-within/row:inline-grid group-hover/row:inline-grid';
</script>

{#snippet open()}
  <Pressable
    inset
    tabindex={tab}
    aria-current={!grid && selected ? 'true' : undefined}
    class={[
      'flex h-full min-w-0 flex-1 items-center gap-2.5 rounded-sm pl-[13px] text-left',
      // Before an action the counts keep clear of the focus ring, which is drawn inside the button.
      action || extra ? 'pr-1' : 'pr-3.5',
    ]}
    {onclick}
  >
    <StatusLetter {status} {from} to={name} />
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

{#snippet act(a: NonNullable<FileRowProps['action']>, more = false)}
  <IconButton
    label={a.label}
    icon={a.icon}
    iconSize={15}
    tabindex={tab}
    busy={a.busy}
    why={a.why}
    onclick={a.onclick}
    class={more && !grid ? revealed('inline-grid') : undefined}
    data-row-extra={more || undefined}
  />
{/snippet}

<div
  class={cn(
    'group/row flex h-[38px] min-w-0 items-center',
    (action || extra) && 'pr-1',
    selected ? 'bg-selected' : 'hover:bg-hover',
    className,
  )}
  {...rest}
  {...grid ? { role: 'row', 'aria-selected': selected, 'aria-label': label } : {}}
>
  {#if grid}
    <div role="gridcell" class="flex h-full min-w-0 flex-1">{@render open()}</div>
    {#if extra}<div role="gridcell" class={revealed('flex')}>{@render act(extra, true)}</div>{/if}
    {#if action}<div role="gridcell" class="flex shrink-0">{@render act(action)}</div>{/if}
  {:else}
    {@render open()}
    {#if extra}{@render act(extra, true)}{/if}
    {#if action}{@render act(action)}{/if}
  {/if}
</div>
