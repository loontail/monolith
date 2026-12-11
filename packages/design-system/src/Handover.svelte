<script lang="ts" module>
  /** What comes shows past this, ms, whatever it shows yet: a wait of its own that never ends holds nothing for good. */
  export const GIVE_MS = 4000;
</script>

<script lang="ts" generics="T">
  // A view that becomes another (a file's Edit its Preview, an archive's entry another, a folder's
  // tree another's): the one that showed stays, as it was, while the one that comes is made unseen
  // behind it and reads, and goes once the one that comes has something to show, in one step.
  // Something to show: no LoadingState of a page or a panel left in it (a row's wait of its own holds
  // nothing). Meanwhile the box is busy for a screen reader; past a moment (`GRACE_MS`) the one that
  // showed gives way to LoadingState's spinner in the middle of the box, seen while the spinner fades
  // in over it, its frames over it too, then unseen where it stands (`give-way`, `Overdue.away`),
  // until the one that comes takes its place; one that came while the spinner stood alone for less
  // than its time (`ALONE_MS`) waits for it, unseen, so no frame shows neither and the spinner never
  // blinks. Where nothing showed yet the view shows at once, with its own wait. Back to the key that
  // still shows, what was coming goes and it shows again. Each view gets the value of its key: the
  // one that comes as it changes, the one that goes the last it had.
  //
  // The view that goes is not touched until it gives way: it stays in its place, its layers and the
  // viewer frames over it as they were; then it is `hidden` (handover.ts), its frames out of sight
  // too. The one that comes is laid out over the same box, unseen (as a hidden tab is), so it
  // measures what it will show; what acts on the page by itself waits until it shows (handover.ts: a
  // viewer frame stays out of sight, an editor takes no focus).
  //
  // For views a value alone cannot hold, components that read for themselves: two of them live for a
  // moment. One view of a value read for it is `Steady`'s.
  import { untrack } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { cn } from './base/utils';
  import type { HandoverState } from './handover';
  import HandoverPlace from './HandoverPlace.svelte';
  import { Overdue } from './hold.svelte';
  import LoadingState from './LoadingState.svelte';
  import type { HandoverProps } from './types';

  let { key, value, children, layer: box, class: className, ...rest }: HandoverProps<T> = $props();

  /** A wait that holds the view that goes. */
  const WAITING = '[data-loading="page"], [data-loading="panel"]';

  interface View {
    readonly id: number;
    readonly key: string;
    readonly value: T;
  }

  let made = 0;
  const first: View = untrack(() => ({ id: made++, key, value }));
  /** The views: the one on screen, and after it the one that comes. */
  let views = $state.raw<View[]>([first]);
  /** The view on screen. */
  let on = $state(first.id);

  // Before the DOM: no frame shows the value of one key in the view of another.
  $effect.pre(() => {
    const k = key;
    const v = value;
    untrack(() => {
      const last = views.at(-1);
      if (last?.key === k) {
        if (last.value !== v) views = [...views.slice(0, -1), { ...last, value: v }];
        return;
      }
      const shown = views.find((view) => view.id === on);
      if (shown?.key === k) {
        // Back to what still shows: what was coming goes.
        views = [{ ...shown, value: v }];
        return;
      }
      const next: View = { id: made++, key: k, value: v };
      if (shown) views = [shown, next];
      else {
        views = [next];
        on = next.id;
      }
    });
  });

  let coming = $derived(views.length > 1);
  /** The view that showed gave way to the spinner. */
  const overdue = new Overdue(() => coming);

  /**
   * The one that showed is going while the spinner fades in, its frames over it still, and hidden
   * once it did; what came while the spinner had not stood its time waits for it, hidden.
   */
  const stateOf = (view: View): HandoverState =>
    view.id !== on ? 'coming' : overdue.away ? 'hidden' : coming ? 'going' : 'shown';

  function handOver(id: number): void {
    const last = views.at(-1);
    if (!last || last.id !== id || on === id) return;
    on = id;
    views = [last];
  }

  /**
   * The view that comes: handed over once nothing in it waits, or past `GIVE_MS`. It is looked at
   * as a frame is about to be drawn, after it came and after each change in it: never between two
   * handlers of one event, where it may not know yet that it is to wait (a search typed, whose
   * pause starts in the field's next handler). One per view: a value that changes while it comes
   * does not start its wait again.
   */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, never rendered
  const watching = new Map<number, Attachment<HTMLElement>>();
  function watch(id: number): Attachment<HTMLElement> {
    const known = watching.get(id);
    if (known) return known;
    for (const old of watching.keys()) if (!views.some((view) => view.id === old)) watching.delete(old);
    const attachment: Attachment<HTMLElement> = (el) => {
      let frame = 0;
      const look = () => {
        frame = 0;
        if (!el.querySelector(WAITING)) handOver(id);
      };
      const soon = () => {
        if (frame === 0) frame = requestAnimationFrame(look);
      };
      const observer = new MutationObserver(soon);
      observer.observe(el, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['data-loading'],
      });
      const timer = setTimeout(() => handOver(id), GIVE_MS);
      soon();
      return () => {
        observer.disconnect();
        cancelAnimationFrame(frame);
        clearTimeout(timer);
      };
    };
    watching.set(id, attachment);
    return attachment;
  }
</script>

<div
  {...rest}
  class={cn('relative flex min-h-0 min-w-0 flex-1 flex-col', className)}
  aria-busy={coming || overdue.late || undefined}
  data-handover={coming || overdue.late ? 'pending' : 'ready'}
>
  {#each views as view (view.id)}
    {@const state = stateOf(view)}
    <!-- What comes is laid out over the box of what shows, unseen and out of reach (as a hidden tab
         is); what shows, or goes, is left as it is, unseen once it gave way. -->
    <div
      class={cn(
        box ?? 'flex min-h-0 min-w-0 flex-1 flex-col',
        state === 'coming' && 'invisible absolute inset-0',
        // The one that showed stays seen while the spinner fades in, then is hidden.
        state === 'going' && overdue.late && 'give-way',
        state === 'hidden' && 'invisible',
      )}
      data-handover-view={state}
      {@attach state === 'coming' && watch(view.id)}
    >
      <HandoverPlace {state}>{@render children(view.value)}</HandoverPlace>
    </div>
  {/each}
  {#if overdue.late}
    <LoadingState scale="panel" after={0} class="absolute inset-0" data-steady-late />
  {/if}
</div>
