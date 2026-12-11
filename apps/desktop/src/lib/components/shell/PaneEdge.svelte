<script lang="ts" module>
  import { layout } from '$lib/stores';
  import { PANES, type PaneId } from '$lib/stores/layout.svelte';

  /**
   * The width a part of a view takes: the one the user gave it, else its own; no more than `max`
   * where the rest needs its room.
   */
  export const paneWidth = (id: PaneId, max = Infinity): number =>
    Math.max(PANES[id].min, Math.min(layout.paneWidth(id) ?? PANES[id].default, max));

  /**
   * The width and the edge of a part of a view whose width the window keeps, where it stands as an
   * island of its own beside the view's (IslandSide): as PaneEdge keeps it.
   */
  export const paneSide = (id: PaneId, label: string) => {
    const bounds = PANES[id];
    return {
      width: (max: number) => paneWidth(id, max),
      edge: {
        label,
        min: bounds.min,
        most: bounds.max,
        default: bounds.default,
        onchange: (width: number) => layout.setPaneWidth(id, width, false),
        onend: (width: number) => layout.setPaneWidth(id, width === bounds.default ? null : width),
        onreset: () => layout.setPaneWidth(id, null),
        data: { 'data-pane-edge': id },
      },
    };
  };
</script>

<script lang="ts">
  // The edge of a part of a view whose width the window keeps (`PANES`): a flex item of no width
  // between the part and the rest, the handle over the line between them. `pane`: which side of the
  // edge the part stands on. Let go at the part's own width, nothing is kept; a double click forgets
  // the width, though the part's own is more than the room it has now.
  import { ResizeHandle } from '@monolith/design-system';

  let {
    id,
    label,
    pane = 'before',
    max,
  }: {
    id: PaneId;
    label: string;
    pane?: 'before' | 'after';
    /** Less than the part's most, where the rest needs its room. */
    max?: number;
  } = $props();

  let bounds = $derived(PANES[id]);
  let top = $derived(Math.max(bounds.min, Math.min(bounds.max, max ?? bounds.max)));
</script>

<div class="relative w-0 shrink-0 self-stretch">
  <ResizeHandle
    axis="x"
    reverse={pane === 'after'}
    class="absolute inset-y-0 left-0 -translate-x-1/2"
    {label}
    value={paneWidth(id, top)}
    min={bounds.min}
    max={top}
    default={bounds.default}
    onchange={(width) => layout.setPaneWidth(id, width, false)}
    onend={(width) => layout.setPaneWidth(id, width === bounds.default ? null : width)}
    onreset={() => layout.setPaneWidth(id, null)}
    data-pane-edge={id}
  />
</div>
