<script lang="ts">
  // Opens the tooltip of what it holds once it is drawn, as Tab does: the key, then the focus on the
  // element marked `data-show-tip`. The page's one tooltip (TipLayer) shows it until the focus or the
  // pointer moves on. With `flash` the element flashes those words instead (`flashTip`: "Copied"),
  // for a minute.
  import type { Snippet } from 'svelte';
  import { flashTip } from '../../../../src/tip';

  let { flash, children }: { flash?: string; children: Snippet } = $props();

  let box = $state<HTMLElement>();

  $effect(() => {
    const target = box?.querySelector<HTMLElement>('[data-show-tip]');
    if (!target) return;
    const timer = setTimeout(() => {
      if (flash) return flashTip(target, flash, 60_000);
      target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
      target.focus({ preventScroll: true });
    }, 100);
    return () => clearTimeout(timer);
  });
</script>

<div class="contents" bind:this={box}>{@render children()}</div>
