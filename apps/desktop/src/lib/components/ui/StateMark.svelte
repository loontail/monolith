<script lang="ts" module>
  import type { MessageKey } from '$lib/i18n/index.svelte';
  import type { MarkState } from './types';

  const NAMES: Readonly<Record<Exclude<MarkState, 'none'>, MessageKey>> = {
    working: 'ui.mark.working',
    needsYou: 'ui.mark.needsYou',
    result: 'ui.mark.result',
    done: 'ui.mark.done',
    failed: 'ui.mark.failed',
    stopped: 'ui.mark.stopped',
    available: 'ui.mark.available',
    off: 'ui.mark.off',
  };

  // Not a border, which is a whole px wide: 1.5 is drawn.
  const RING = 'inset-ring-[1.5px] inset-ring-muted forced-colors:border forced-colors:border-[CanvasText]';

  /** A dot, a ring, or nothing; what works has a spinner instead. */
  const LOOK: Readonly<Record<Exclude<MarkState, 'working'>, string>> = {
    needsYou: 'dot-attention',
    result: 'dot-ok',
    done: 'dot-ok',
    failed: 'dot-error',
    stopped: RING,
    available: RING,
    off: 'bg-selected forced-colors:border forced-colors:border-[GrayText]',
    none: '',
  };

  /** What a mark is called; an empty one has no name. */
  export function markName(state: MarkState): MessageKey | null {
    return state === 'none' ? null : NAMES[state];
  }
</script>

<script lang="ts">
  // What a chat, an agent or a tool is doing (design-system.md 2.10): a spinner works, amber needs
  // the user, green is a new result or done, red failed, a ring is known but idle. Never by colour
  // alone: it has a name, a tooltip and a place.
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import Spinner from './Spinner.svelte';
  import { named } from './tip';
  import type { StateMarkProps } from './types';

  let { state, size = 'md', label, class: className, ...rest }: StateMarkProps = $props();

  let key = $derived(markName(state));
</script>

<span
  {...named(key === null ? undefined : (label ?? i18n.t(key)))}
  {...rest}
  class={cn('inline-grid shrink-0 place-items-center', size === 'md' && 'size-4', className)}
  data-mark={state}
>
  {#if state === 'working'}
    <Spinner size={size === 'badge' ? 9 : size === 'lg' ? 22 : 12} />
  {:else}
    <span class={cn('block rounded-full', size === 'badge' ? 'size-[7px]' : 'size-2', LOOK[state])}></span>
  {/if}
</span>
