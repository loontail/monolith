<script lang="ts">
  // A project: a rounded square (its corners 28 % of its side) filled with the diagonal of two tones
  // of its colour an AI account has, its sign or letters white, the sign weighed by the mark's size
  // (`glyphWeight`); an emoji stands on a tint of the colour instead. The shape tells it from an
  // account (a circle). Without a colour it is the neutral ground of what is selected. The colour is
  // data, the same in both themes (`identityMark` gives the stops; only #rrggbb reaches the style).
  // Its corner may carry the strongest mark of its chats, on a disc of the surface it stands on. The
  // letters are drawn, not text, so a menu's type-ahead finds a row by its name.
  import { identityColor, identityMark } from '$lib/identity';
  import { cn } from '$lib/utils';
  import { markFace } from './mark';
  import StateMark from './StateMark.svelte';
  import { named } from './tip';
  import type { ProjectMarkProps } from './types';

  let {
    glyph,
    letters,
    color,
    emoji,
    size = 32,
    badge = null,
    label,
    class: className,
    ...rest
  }: ProjectMarkProps = $props();

  /** The emoji whose picture did not load. */
  let broken = $state<string | null>(null);
  let face = $derived(markFace({ glyph, emoji, fallback: letters, size, broken: broken === emoji }));
  let fill = $derived(color === null ? null : identityMark(identityColor(color)).fill);
</script>

<span
  {...named(label)}
  {...rest}
  class={cn(
    'project-mark relative inline-grid shrink-0 place-items-center leading-none font-semibold select-none',
    !fill ? 'plain' : face.kind === 'emoji' ? 'identity-plate' : 'identity-fill',
    face.kind === 'letters' && 'before:content-[attr(data-letters)]',
    className,
  )}
  style:width="{size}px"
  style:height="{size}px"
  style:border-radius="{Math.round(size * 0.28)}px"
  style:font-size="{face.fontSize}px"
  style:--glyph-line="{face.line}px"
  style:--glyph-nudge={face.nudge}
  style:--fill-from={fill?.[0]}
  style:--fill-mid={fill?.[1]}
  style:--fill-to={fill?.[2]}
  data-project-mark={face.kind === 'emoji' ? 'emoji' : glyph}
  data-letters={face.kind === 'letters' ? face.letters : undefined}
  data-emoji={face.kind === 'emoji' ? emoji : undefined}
>
  {#if face.icon}
    <face.icon size={face.box} />
  {:else if face.picture}
    <img
      src={face.picture}
      alt=""
      width={face.pictureBox}
      height={face.pictureBox}
      draggable="false"
      onerror={() => (broken = emoji ?? null)}
    />
  {/if}
  {#if badge}
    <span class="badge absolute -top-1 -right-1 grid size-[13px] place-items-center rounded-full">
      <StateMark state={badge} size="badge" />
    </span>
  {/if}
</span>

<style>
  .project-mark {
    letter-spacing: -0.01em;
  }
  .project-mark.plain {
    background-color: var(--selected);
    box-shadow: inset 0 0 0 1px var(--line-strong);
    color: var(--fg-nav);
  }
  .project-mark.plain > :global(svg) {
    stroke-width: var(--glyph-line);
    translate: var(--glyph-nudge, none);
  }
  .badge {
    background-color: var(--surface);
  }
  @media (forced-colors: active) {
    .project-mark.plain {
      forced-color-adjust: none;
      background-color: Canvas;
      box-shadow: inset 0 0 0 1px CanvasText;
      color: CanvasText;
    }
  }
</style>
