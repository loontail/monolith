<script lang="ts">
  // A project: a rounded square of a tint of its colour, its sign or letters in a shade of it, so it
  // never reads as an account (a circle, solid). Without a colour it is the neutral ground of what is
  // selected. The colour is data, the same in both themes, mixed with the surface it stands on; only
  // #rrggbb reaches the style. Its corner may carry the strongest mark of its chats, on a disc of
  // that surface. The letters are drawn, not text, so a menu's type-ahead finds a row by its name.
  import { identityColor } from '$lib/identity';
  import { lettersAt } from '$lib/projects/look';
  import { cn } from '$lib/utils';
  import { projectGlyphIcon } from './glyphs';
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

  let Icon = $derived(projectGlyphIcon(glyph));
  let shown = $derived(lettersAt(letters, size));
  /** Even sizes of the icon scale: about half of the tile, a little more when it is small. */
  let iconSize = $derived(size >= 40 ? 20 : size >= 32 ? 16 : size >= 24 ? 14 : size >= 20 ? 12 : 10);
  let fontSize = $derived(Math.max(12, Math.round(size * ([...shown].length > 1 ? 0.37 : 0.46))));
</script>

<span
  {...named(label)}
  {...rest}
  class={cn(
    'project-mark relative inline-grid shrink-0 place-items-center leading-none font-semibold select-none',
    color === null && 'plain',
    size < 24 && 'small',
    !Icon && 'before:content-[attr(data-letters)]',
    className,
  )}
  style:width="{size}px"
  style:height="{size}px"
  style:border-radius="{Math.round(size * 0.28)}px"
  style:font-size="{fontSize}px"
  style:--project-color={color === null ? undefined : identityColor(color)}
  data-project-mark={glyph}
  data-letters={Icon ? undefined : shown}
>
  {#if Icon}<Icon size={iconSize} />{/if}
  {#if badge}
    <span class="badge absolute -top-1 -right-1 grid size-[13px] place-items-center rounded-full">
      <StateMark state={badge} size="badge" />
    </span>
  {/if}
</span>

<style>
  .project-mark {
    /* What the style gives; neutral without it. */
    --project-color: var(--fg-faint);
    background-color: color-mix(in srgb, var(--project-color) 30%, var(--surface));
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--project-color) 52%, transparent);
    color: color-mix(in srgb, var(--project-color) 38%, var(--fg));
    letter-spacing: -0.01em;
  }
  .project-mark > :global(svg) {
    stroke-width: 1.9;
  }
  .project-mark.small > :global(svg) {
    stroke-width: 2.3;
  }
  .project-mark.plain {
    background-color: var(--selected);
    box-shadow: inset 0 0 0 1px var(--line-strong);
    color: var(--fg-nav);
  }
  .badge {
    background-color: var(--surface);
  }
  @media (forced-colors: active) {
    .project-mark {
      forced-color-adjust: none;
      background-color: Canvas;
      box-shadow: inset 0 0 0 1px CanvasText;
      color: CanvasText;
    }
  }
</style>
