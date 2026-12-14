<script lang="ts">
  // A part of a view that stands as an island of its own beside the view's (sideRoom.svelte.ts): a
  // document's outline, an archive's tree, the bytes' inspector, a list beside the thing chosen in
  // it. In an island that may be split it is drawn there, its edge the frame between the two, and
  // nothing stands in its place here. Elsewhere (an island that is not split, or one whose side
  // another part has) it stands here, in the view's row, as a column on the well with a line beside
  // it and its edge on that line. `rest` is what the view keeps beside it; its width is its own.
  import { untrack } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { cn } from './base/utils';
  import { islandRoom, type SideRequest } from './sideRoom.svelte';
  import ResizeHandle from './ResizeHandle.svelte';
  import type { IslandSideProps } from './types';

  let { at = 'start', rest, width, edge, class: className, children, ...attrs }: IslandSideProps = $props();

  const room = islandRoom();
  const request: SideRequest = {
    get at() {
      return at;
    },
    get rest() {
      return rest;
    },
    width: (max) => width(max),
    get edge() {
      return edge;
    },
    body,
  };

  /** The island's side is free, or this part's: it stands there (another part may have it first). */
  let free = $derived(room !== undefined && (room.side === null || room.side === request));
  let apart = $state(false);
  $effect(() => {
    if (!room || !free) return;
    untrack(() => {
      if (room.side === null) room.side = request;
    });
    apart = true;
    return () => (apart = false);
  });
  // Gone, it gives the side back.
  $effect(() => () => {
    if (room?.side === request) room.side = null;
  });

  // In its view's row: the room of that row, measured.
  let across = $state(0);
  const measure: Attachment<HTMLElement> = (el) => {
    const row = el.parentElement;
    if (!row || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(() => (across = row.clientWidth));
    watch.observe(row);
    return () => watch.disconnect();
  };
  let most = $derived(Math.min(edge.most, Math.max(edge.min, across > 0 ? across - rest : edge.most)));
  let inRow = $derived(width(most));
</script>

{#snippet body()}
  <!-- A pane of its own (`data-pane`): its head ends on its line, as the view's does. -->
  <div class={cn('flex min-h-0 min-w-0 flex-1 flex-col', className)} data-pane {...attrs}>
    {@render children()}
  </div>
{/snippet}

{#snippet handle()}
  <div class="relative w-0 shrink-0 self-stretch">
    <ResizeHandle
      axis="x"
      reverse={at === 'end'}
      class="absolute inset-y-0 -left-handle-out"
      label={edge.label}
      value={inRow}
      min={edge.min}
      max={most}
      default={edge.default}
      onchange={edge.onchange}
      onend={edge.onend}
      onreset={edge.onreset}
      {...edge.data}
    />
  </div>
{/snippet}

{#if !apart}
  {#if at === 'end'}{@render handle()}{/if}
  <div
    class={cn('flex shrink-0 flex-col surface-side border-line', at === 'start' ? 'border-r' : 'border-l')}
    style:width="{inRow}px"
    data-island-side-inline
    {@attach measure}
  >
    {@render body()}
  </div>
  {#if at === 'start'}{@render handle()}{/if}
{/if}
