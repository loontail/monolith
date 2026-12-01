<script lang="ts">
  // The bar of the context's window: one track, the three parts in their plain colours
  // (Conversation, Built in, Added by you; one part before a report told them), and where it
  // compacts on its own: a tick as high as the bar on a whole pixel, what lies past it (the CLI keeps
  // it for compacting) hatched up to the bar's rounded end, and "compacts here" under the bar, ending
  // at the tick. The track clips what it holds to its own rounded ends. Low, the conversation (or the
  // one part) is amber, as the figure above it.
  import { spaceBar, tickAt, type Space } from '$lib/context/space';
  import { useTitle } from '$lib/context/usage';
  import { i18n } from '$lib/i18n/index.svelte';

  interface Props {
    space: Space;
    class?: string;
  }

  let { space, class: className }: Props = $props();
  const t = i18n.t;
  /** The tick's width, px. */
  const TICK = 2;

  let bar = $derived(spaceBar(space));
  let percent = $derived(space.window ? Math.min(100, Math.round((space.used / space.window) * 100)) : 0);
  let words = $derived(
    useTitle({ used: space.used, window: space.window, autoCompactAt: space.compactAt }, t),
  );
  /** The track's width, px; 0 before it is laid out. */
  let width = $state(0);
  /** Where it compacts: on a whole pixel once the track has a width, else in per cent. */
  let at = $derived(
    bar?.mark == null ? null : width > 0 ? `${tickAt(bar.mark, width, TICK)}px` : `${bar.mark}%`,
  );
</script>

{#if bar}
  <div class={['relative', at !== null && 'pb-5', className]} data-space-bar>
    <div
      class={['track', space.low && 'low']}
      bind:clientWidth={width}
      role="meter"
      aria-label={t('ctx.space.meter')}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      aria-valuetext={words}
    >
      {#if at !== null}<i class="kept" style:left={at}></i>{/if}
      {#each bar.parts as part (part.group)}
        <i class={['part', part.group]} style:width="{part.percent}%" data-part={part.group}></i>
      {/each}
      {#if at !== null}<i class="tick" style:left={at} style:width="{TICK}px" data-space-tick></i>{/if}
    </div>
    {#if at !== null}
      <!-- It ends where the tick does; without room for it before the tick, it starts with the bar. -->
      <span class="name text-caption text-faint" style:width="calc({at} + {TICK}px)" data-space-mark>
        {t('ctx.space.compactsHere')}
      </span>
    {/if}
  </div>
{/if}

<style>
  .track {
    position: relative;
    display: flex;
    height: 10px;
    overflow: hidden;
    border-radius: 5px;
    background: var(--selected);
  }
  .track > i {
    display: block;
    flex: none;
    height: 100%;
  }
  .part {
    position: relative;
    box-shadow: 2px 0 0 var(--surface);
  }
  .conversation,
  .used {
    background: var(--fg-muted);
  }
  .builtIn {
    background: var(--edge);
  }
  .added {
    background: var(--info-fill);
  }
  .low .conversation,
  .low .used {
    background: var(--attention-fill);
  }
  .kept {
    position: absolute;
    top: 0;
    right: 0;
    background: repeating-linear-gradient(135deg, var(--line-strong) 0 1.5px, transparent 1.5px 4.5px);
  }
  .tick {
    position: absolute;
    top: 0;
    background: var(--fg-faint);
  }
  .name {
    position: absolute;
    bottom: 0;
    left: 0;
    min-width: max-content;
    text-align: right;
    white-space: nowrap;
  }
  @media (forced-colors: active) {
    .track {
      outline: 1px solid CanvasText;
    }
  }
</style>
