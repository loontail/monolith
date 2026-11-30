<script lang="ts">
  // A part of the Find window: its mark, its name and what it is set to; a click opens what sets it
  // under it. One that is set by a control on its own row (`control`) does not open.
  import type { Snippet } from 'svelte';
  import { Pressable, type IconComponent } from '$lib/components/ui';
  import { ChevronDown, ChevronRight } from '$lib/components/ui/icons';

  interface Props {
    icon: IconComponent;
    title: string;
    /** What it is set to. */
    value?: string;
    open?: boolean;
    /** What sets it, on its row instead of under it. */
    control?: Snippet;
    children?: Snippet;
    id: string;
  }

  let { icon: Icon, title, value = '', open = $bindable(false), control, children, id }: Props = $props();
  const uid = $props.id();
</script>

<div class="border-t border-line py-1" data-find-section={id}>
  {#if control}
    <div class="flex h-8 items-center gap-2 px-1">
      <Icon size={14} class="shrink-0 text-muted" />
      <span id="{uid}-title" class="min-w-0 flex-1 truncate font-semibold">{title}</span>
      {@render control()}
    </div>
  {:else}
    <Pressable
      class="flex h-8 w-full items-center gap-2 rounded-sm px-1 text-left over:bg-hover"
      aria-expanded={open}
      aria-controls="{uid}-body"
      onclick={() => (open = !open)}
    >
      <Icon size={14} class="shrink-0 text-muted" />
      <span class="min-w-0 shrink-0 font-semibold">{title}</span>
      <span class="min-w-0 flex-1 truncate text-right text-muted" data-find-value>{value}</span>
      {#if open}<ChevronDown size={12} class="shrink-0 text-faint" />{:else}<ChevronRight
          size={12}
          class="shrink-0 text-faint"
        />{/if}
    </Pressable>
    {#if open && children}
      <div id="{uid}-body" class="px-1 pt-1 pb-1.5">{@render children()}</div>
    {/if}
  {/if}
</div>
