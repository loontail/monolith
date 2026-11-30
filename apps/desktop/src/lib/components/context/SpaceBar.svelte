<script lang="ts">
  // The bar of the context's window: one track, the three parts in their plain colours
  // (Conversation, Built in, Added by you; one part before a report told them), what the CLI keeps
  // for compacting hatched at its end and where it compacts as a tick, named under it on the home.
  // Low, the conversation (or the one part) is amber, as the figure above it.
  import { spaceBar, type Space } from '$lib/context/space';
  import { useTitle } from '$lib/context/usage';
  import { i18n } from '$lib/i18n/index.svelte';

  interface Props {
    space: Space;
    /** The thin one of a page, without the tick's name. */
    thin?: boolean;
    class?: string;
  }

  let { space, thin = false, class: className }: Props = $props();
  const t = i18n.t;

  let bar = $derived(spaceBar(space));
  let percent = $derived(space.window ? Math.min(100, Math.round((space.used / space.window) * 100)) : 0);
  let words = $derived(
    useTitle({ used: space.used, window: space.window, autoCompactAt: space.compactAt }, t),
  );
  /** The tick's name stands centred under it, or ends at it near an end of the bar. */
  let align = $derived(
    bar?.mark == null ? 'center' : bar.mark < 12 ? 'start' : bar.mark > 88 ? 'end' : 'center',
  );
</script>

{#if bar}
  <div class={['relative', !thin && bar.mark !== null && 'pb-5', className]} data-space-bar>
    <div
      class={['track', thin && 'thin', space.low && 'low']}
      role="meter"
      aria-label={t('ctx.page.home')}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      aria-valuetext={words}
    >
      {#if bar.kept !== null}<i class="kept" style:width="{bar.kept}%"></i>{/if}
      {#each bar.parts as part, i (part.group)}
        <i
          class={['part', part.group, i === 0 && 'first']}
          style:width="{part.percent}%"
          data-part={part.group}
        ></i>
      {/each}
      {#if bar.mark !== null}<i class="tick" style:left="{bar.mark}%"></i>{/if}
    </div>
    {#if !thin && bar.mark !== null}
      <span class="name {align} text-caption text-faint" style:left="{bar.mark}%" data-space-mark>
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
    border-radius: 5px;
    background: var(--selected);
  }
  .track.thin {
    height: 6px;
    border-radius: 3px;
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
  .first {
    border-radius: 5px 0 0 5px;
  }
  .thin .first {
    border-radius: 3px 0 0 3px;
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
    bottom: 0;
    border-radius: 0 5px 5px 0;
    background: repeating-linear-gradient(135deg, var(--line-strong) 0 1.5px, transparent 1.5px 4.5px);
  }
  .thin .kept {
    border-radius: 0 3px 3px 0;
  }
  .tick {
    position: absolute;
    top: -4px;
    bottom: -4px;
    width: 2px;
    margin-left: -1px;
    border-radius: 1px;
    background: var(--fg-faint);
  }
  .thin .tick {
    top: -3px;
    bottom: -3px;
  }
  .name {
    position: absolute;
    bottom: 0;
    white-space: nowrap;
  }
  .name.center {
    transform: translateX(-50%);
  }
  .name.end {
    transform: translateX(-100%);
  }
  @media (forced-colors: active) {
    .track {
      outline: 1px solid CanvasText;
    }
  }
</style>
