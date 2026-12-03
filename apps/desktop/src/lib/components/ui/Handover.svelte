<script lang="ts" module>
  /** What comes shows past this, ms, whatever it shows yet: a wait of its own that never ends holds nothing for good. */
  export const GIVE_MS = 4000;
</script>

<script lang="ts" generics="T">
  // A view that becomes another (a file's Edit its Preview, an archive's entry another, a folder's
  // tree another's): the one that showed stays, as it was, over the one that comes while that one is
  // made and reads, and goes once the one that comes has something to show, in one step. Something to
  // show: no LoadingState of a page or a panel left in it (a row's wait of its own holds nothing).
  // Meanwhile the box is busy for a screen reader and, past LoadingState's moment, the quiet line
  // glides along the top of what still shows (LateLine). Where nothing showed yet the view shows at
  // once, with its own wait. Back to the key that still shows, what was coming goes. Each view gets
  // the value of its key: the one that comes as it changes, the one that goes the last it had.
  //
  // For views a value alone cannot hold, components that read for themselves: two of them live for a
  // moment. One view of a value read for it is `Steady`'s.
  import { untrack } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { cn } from '$lib/utils';
  import LateLine from './LateLine.svelte';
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
   * pause starts in the field's next handler).
   */
  const watch =
    (id: number): Attachment<HTMLElement> =>
    (el) => {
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
</script>

<div
  {...rest}
  class={cn('relative flex min-h-0 min-w-0 flex-1 flex-col', className)}
  aria-busy={coming || undefined}
  data-handover={coming ? 'pending' : 'ready'}
>
  {#each views as view (view.id)}
    {@const going = coming && view.id === on}
    <!-- What goes lies over what comes, on the ground it stands on; each is a stacking context of its
         own, so nothing of what comes reaches over it. -->
    <div
      class={cn(
        'isolate',
        box ?? 'flex min-h-0 min-w-0 flex-1 flex-col',
        going && 'absolute inset-0 z-sticky surface-own',
      )}
      data-handover-view={going ? 'going' : view.id === on ? 'shown' : 'coming'}
      {@attach view.id !== on && watch(view.id)}
    >
      {@render children(view.value)}
      {#if going}<LateLine />{/if}
    </div>
  {/each}
</div>
