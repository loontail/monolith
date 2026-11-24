<script lang="ts">
  // Slim panel tabs (docs/design/ide-layout.md §3.2): 12 px labels with no surface; the
  // active one in full text with a 1.5 px line under it at the strip's bottom edge. The
  // strip's height comes from the parent (the context panel's 32 px section headers). Tabs
  // that do not fit scroll inside the row, which fades at the edge while more is there (the
  // section's menu lists them all); the active tab scrolls into view.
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
  let more = $state(false);

  $effect(() => {
    const el = row;
    if (!el) return;
    const measure = () => (more = el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    el.addEventListener('scroll', measure, { passive: true });
    measure();
    return () => {
      observer.disconnect();
      el.removeEventListener('scroll', measure);
    };
  });

  $effect(() => {
    const id = active;
    void items.length;
    if (id)
      row
        ?.querySelector<HTMLElement>(`[data-panel-tab="${CSS.escape(id)}"]`)
        ?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  });
</script>

<div
  bind:this={row}
  role="tablist"
  aria-label={label}
  class={cn(
    'flex h-full min-w-0 items-stretch gap-3 overflow-x-auto [scrollbar-width:none]',
    more && '[mask-image:linear-gradient(to_right,black_calc(100%-28px),transparent)]',
  )}
>
  {#each items as item (item.id)}
    {@const on = item.id === active}
    <button
      type="button"
      role="tab"
      aria-selected={on}
      class={cn(
        'relative flex shrink-0 items-center gap-1 text-[12px] whitespace-nowrap text-muted-foreground transition-colors duration-150 outline-none hover:text-foreground focus-visible:text-foreground focus-visible:underline',
        on && 'text-foreground',
      )}
      onclick={() => onselect(item.id)}
      data-panel-tab={item.id}
    >
      {item.label}
      {#if item.count}
        <span class="text-[11px] text-faint tabular-nums">{item.count}</span>
      {/if}
      {#if on}
        <span class="absolute inset-x-0 bottom-0 h-[1.5px] rounded-full bg-foreground/75" aria-hidden="true"
        ></span>
      {/if}
    </button>
  {/each}
</div>
