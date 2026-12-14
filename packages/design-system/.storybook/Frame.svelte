<script lang="ts">
  // What a story stands on, as in the window: the frame (`surface-window`, the app's own drawing
  // under glass) with an island on it (`surface-sheet`), the story inside. `frame` says which:
  //   island  on an island of the frame, as most of the app (the default)
  //   frame   on the frame itself, as the side bar, the title row and the tabs
  //   bare    nothing round it: the story draws its whole page (Foundations, a whole window)
  // `pseudo` forces states on what it names, as `data-force` does on an element (./pseudo.ts).
  // Tooltips work inside, as in the window; `tips: false` leaves them to the story (TooltipProvider's own).
  import type { Snippet } from 'svelte';
  import TooltipProvider from '../src/TooltipProvider.svelte';
  import { forceStates, type PseudoParameter } from './pseudo';

  let {
    frame = 'island',
    pseudo,
    tips = true,
    children,
  }: {
    frame?: 'island' | 'frame' | 'bare';
    pseudo?: PseudoParameter;
    tips?: boolean;
    children: Snippet;
  } = $props();

  let root = $state<HTMLElement>();

  // After the story has drawn, and again when it draws anew.
  $effect(() => {
    if (!root) return;
    let undo = () => {};
    const frameId = requestAnimationFrame(() => (undo = forceStates(root as HTMLElement, pseudo)));
    return () => {
      cancelAnimationFrame(frameId);
      undo();
    };
  });
</script>

{#snippet page()}
  {#if frame === 'bare'}
    <div class="min-h-screen surface-ground text-fg" data-story bind:this={root}>
      {@render children()}
    </div>
  {:else}
    <div class="flex min-h-screen flex-col surface-window p-2 text-fg" data-story-frame>
      {#if frame === 'island'}
        <div class="relative flex min-h-0 flex-1 flex-col surface-sheet" data-island>
          <div class="p-6" data-story bind:this={root}>
            {@render children()}
          </div>
        </div>
      {:else}
        <div class="p-4" data-story bind:this={root}>
          {@render children()}
        </div>
      {/if}
    </div>
  {/if}
{/snippet}

{#if tips}
  <TooltipProvider>{@render page()}</TooltipProvider>
{:else}
  {@render page()}
{/if}
