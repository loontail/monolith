<script lang="ts">
  // A project: a rounded square (its corners 28 % of its side) filled with the diagonal of two tones
  // of its colour an AI account has, its sign or letters white, the sign weighed by the mark's size
  // (`glyphWeight`). The shape tells it from an account (a circle). Without a colour it is the neutral
  // ground of what is selected. The colour is data, the same in both themes (`identityMark` gives
  // the stops; only #rrggbb reaches the style). Its corner may carry the strongest mark of its chats,
  // on a disc of the surface it stands on. The letters are drawn, not text, so a menu's type-ahead
  // finds a row by its name.
  import { identityColor, identityMark } from '$lib/identity';
  import { lettersAt } from '$lib/projects/look';
  import { cn } from '$lib/utils';
  import { glyphNudge, glyphWeight, projectGlyphIcon } from './glyphs';
  import StateMark from './StateMark.svelte';
  import { named } from './tip';
  import type { ProjectMarkProps } from './types';

  let {
    glyph,
    letters,
    color,
    size = 32,
    badge = null,
    label,
    class: className,
    ...rest
  }: ProjectMarkProps = $props();

  /** Two letters' size from a tile's size on, px; one letter is as large as an account's. */
  const TWO: readonly (readonly [number, number])[] = [
    [44, 17],
    [40, 16],
    [34, 14],
    [32, 13],
    [28, 12],
  ];

  let Icon = $derived(projectGlyphIcon(glyph));
  let shown = $derived(lettersAt(letters, size));
  let weight = $derived(glyphWeight(size));
  let fontSize = $derived(
    [...shown].length > 1 ? (TWO.find(([from]) => size >= from)?.[1] ?? 11) : weight.letter,
  );
  let fill = $derived(color === null ? null : identityMark(identityColor(color)).fill);
</script>

<span
  {...named(label)}
  {...rest}
  class={cn(
    'project-mark relative inline-grid shrink-0 place-items-center leading-none font-semibold select-none',
    fill ? 'identity-fill' : 'plain',
    !Icon && 'before:content-[attr(data-letters)]',
    className,
  )}
  style:width="{size}px"
  style:height="{size}px"
  style:border-radius="{Math.round(size * 0.28)}px"
  style:font-size="{fontSize}px"
  style:--glyph-line="{weight.line}px"
  style:--glyph-nudge={glyphNudge(glyph, weight.box)}
  style:--fill-from={fill?.[0]}
  style:--fill-mid={fill?.[1]}
  style:--fill-to={fill?.[2]}
  data-project-mark={glyph}
  data-letters={Icon ? undefined : shown}
>
  {#if Icon}<Icon size={weight.box} />{/if}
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
