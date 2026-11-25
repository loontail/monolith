<script lang="ts">
  // Slim panel tabs (docs/design/ide-layout.md §3.2): 12 px labels with no surface; the
  // active one in full text with a 1.5 px line under it at the strip's bottom edge. The
  // strip's height comes from the parent (the context panel's 32 px section headers). Tabs
  // that do not fit scroll inside the row, over the app's scroll bar (the section's menu lists
  // them all); the active tab and a focused one scroll into view.
  import { Pressable } from '$lib/components/ui';
  import { cn } from '$lib/utils';

  let {
    items,
    active,
    label,
    onselect,
  }: {
    items: readonly { id: string; label: string; count?: number }[];
    /** The open tab, or null while its section is folded (no line then). */
    active: string | null;
    label: string;
    onselect: (id: string) => void;
  } = $props();

  let row: HTMLElement | undefined = $state();

  /** The browser leaves a tab that takes the focus half outside the row. */
  const reveal = (tab: HTMLElement | null | undefined) =>
    tab?.scrollIntoView({ inline: 'nearest', block: 'nearest' });

  $effect(() => {
    const id = active;
    void items.length;
    if (id) reveal(row?.querySelector<HTMLElement>(`[data-panel-tab="${CSS.escape(id)}"]`));
  });
</script>

<div
  bind:this={row}
  role="tablist"
  aria-label={label}
  class="flex h-full min-w-0 items-stretch gap-3 overflow-x-auto overflow-y-hidden"
>
  {#each items as item (item.id)}
    {@const on = item.id === active}
    <Pressable
      role="tab"
      inset
      aria-selected={on}
      class={cn(
        'relative flex shrink-0 items-center gap-1 text-caption whitespace-nowrap text-muted transition-colors hover:text-fg',
        on && 'text-fg',
      )}
      onclick={() => onselect(item.id)}
      onfocus={(e) => reveal(e.currentTarget)}
      data-panel-tab={item.id}
    >
      {item.label}
      {#if item.count}
        <span class="text-caption text-faint tabular-nums">{item.count}</span>
      {/if}
      {#if on}
        <span class="absolute inset-x-0 bottom-0 h-[1.5px] rounded-xs bg-fg/75" aria-hidden="true"></span>
      {/if}
    </Pressable>
  {/each}
</div>
