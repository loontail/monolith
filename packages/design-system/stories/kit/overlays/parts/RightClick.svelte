<script lang="ts">
  // Right-clicks what it holds once it is drawn, as the user would: at `x`, `y` px into the element
  // marked `data-right-click`, so a context menu opens there by itself.
  import type { Snippet } from 'svelte';

  let { x = 40, y = 16, children }: { x?: number; y?: number; children: Snippet } = $props();

  let box = $state<HTMLElement>();

  $effect(() => {
    const target = box?.querySelector<HTMLElement>('[data-right-click]');
    if (!target) return;
    const frame = requestAnimationFrame(() => {
      const at = target.getBoundingClientRect();
      const point = { bubbles: true, cancelable: true, button: 2, clientX: at.left + x, clientY: at.top + y };
      target.dispatchEvent(new MouseEvent('contextmenu', point));
    });
    return () => cancelAnimationFrame(frame);
  });
</script>

<div class="contents" bind:this={box}>{@render children()}</div>
