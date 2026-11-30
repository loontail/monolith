<script lang="ts">
  // Where Find floats over the Git tab's body: over the refs at first, where it may stand while
  // the graph and the commit are seen whole; dragged by its head anywhere in the body, and kept
  // there. Open it is the window; folded while something filters, its chip in the same place.
  // While the tab shows, Find reads the commits it keeps from where the branches' focus says,
  // whether the graph or a file stands in the middle.
  import { setFindAt } from '$lib/git';
  import { scopeOf } from '$lib/git/solo';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { gitUi } from '$lib/git/ui.svelte';
  import FindChip from './FindChip.svelte';
  import FindWindow from './FindWindow.svelte';

  let { projectId, repo, visible }: { projectId: string; repo: RepoState; visible: boolean } = $props();

  /** Its own place, px from the body's corner. */
  const HOME = { x: 8, y: 8 };
  /** What stays in the body when it is dragged to an edge, px. */
  const KEEP = 48;

  let box = $state<HTMLElement>();
  /** While it is dragged: where it is. */
  let moving = $state.raw<{ x: number; y: number } | null>(null);
  let at = $derived(moving ?? gitUi.findAt ?? HOME);
  let find = $derived(repo.find);

  $effect(() => {
    const refs = repo.refs;
    if (!visible || !refs) return;
    find.follow(scopeOf(repo.focus, refs.tips, refs.locals, repo.graph.head));
  });

  /** Within the body, its head at least partly. */
  function within(x: number, y: number): { x: number; y: number } {
    const body = box?.offsetParent;
    if (!(body instanceof HTMLElement) || !box) return { x, y };
    const maxX = Math.max(0, body.clientWidth - Math.min(box.offsetWidth, KEEP * 3));
    const maxY = Math.max(0, body.clientHeight - KEEP);
    return { x: Math.round(Math.min(Math.max(0, x), maxX)), y: Math.round(Math.min(Math.max(0, y), maxY)) };
  }

  let start: { x: number; y: number; px: number; py: number } | null = null;

  /** A press on the head, not on one of its controls, drags it. */
  function onpointerdown(event: PointerEvent) {
    const on = event.target instanceof Element ? event.target : null;
    if (event.button !== 0 || !on?.closest('[data-find-grip]')) return;
    if (on.closest('button, input, [role="radio"], [role="checkbox"], [role="button"]')) return;
    event.preventDefault();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    start = { x: at.x, y: at.y, px: event.clientX, py: event.clientY };
  }

  function onpointermove(event: PointerEvent) {
    if (!start) return;
    moving = within(start.x + event.clientX - start.px, start.y + event.clientY - start.py);
  }

  function onpointerup() {
    if (!start) return;
    start = null;
    if (moving) setFindAt(moving.x === HOME.x && moving.y === HOME.y ? null : moving);
    moving = null;
  }
</script>

{#if find.shown !== 'closed'}
  <!-- svelte-ignore a11y_no_static_element_interactions (its head is dragged; the keys have its controls) -->
  <div
    bind:this={box}
    class="absolute z-float max-w-[calc(100%-16px)]"
    style:left="{at.x}px"
    style:top="{at.y}px"
    style:max-height="calc(100% - {at.y}px - 8px)"
    {onpointerdown}
    {onpointermove}
    {onpointerup}
    onpointercancel={onpointerup}
    data-find-float={find.shown}
  >
    {#if find.shown === 'open'}
      <FindWindow {projectId} {repo} />
    {:else}
      <FindChip {repo} />
    {/if}
  </div>
{/if}
