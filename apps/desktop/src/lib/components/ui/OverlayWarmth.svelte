<script lang="ts">
  // The first overlay a page shows is the first frost the engine draws: a backdrop blur over a rounded
  // clip, a soft shadow, a fade, and what stands in it (an icon, words, a key's cap) drawn into the
  // frost's own pass. The GPU makes its programs for all of that as they are first needed, in the frame
  // that shows the menu, and that frame is late. So once the page is idle after its start, one menu's
  // panel with one row comes for the time of its coming, all but unseen (a hundredth of its opacity,
  // no pointer, nothing a reader hears), and goes: the first menu the user opens comes nearly as fast
  // as any after it. The engine keeps those programs from then on, across starts too.
  import { onMount } from 'svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { Ellipsis } from './icons';
  import Keys from './Keys.svelte';
  import { menuPanel, menuRow } from './menu/look';

  const t = i18n.t;
  /** After the start, and then once the page is idle, or after `IDLE_MS` at most. */
  const AFTER_MS = 1500;
  const IDLE_MS = 2000;
  /** It goes after its coming, or after this where its motion never ends (less motion, no engine). */
  const GONE_MS = 600;

  let drawn = $state(false);

  onMount(() => {
    let idle: number | null = null;
    let gone: ReturnType<typeof setTimeout> | undefined;
    const draw = () => {
      drawn = true;
      gone = setTimeout(() => (drawn = false), GONE_MS);
    };
    const start = setTimeout(() => {
      if (typeof requestIdleCallback === 'function') idle = requestIdleCallback(draw, { timeout: IDLE_MS });
      else draw();
    }, AFTER_MS);
    return () => {
      clearTimeout(start);
      clearTimeout(gone);
      if (idle !== null) cancelIdleCallback(idle);
    };
  });
</script>

{#if drawn}
  <div
    class={[menuPanel, 'pointer-events-none fixed right-2 bottom-2 opacity-[0.01]']}
    aria-hidden="true"
    data-state="open"
    data-overlay-warmth
    onanimationend={(e) => {
      if (e.target === e.currentTarget) drawn = false;
    }}
  >
    <div class={menuRow()}>
      <Ellipsis size={16} class="shrink-0 text-muted" />
      <span class="flex-1">{t('ui.copy')}</span>
      <Keys keys={['Ctrl', 'C']} size="sm" />
    </div>
  </div>
{/if}
