<script lang="ts">
  // An AI account: a circle filled with a diagonal of two tones of its colour, its first letter (or
  // the one or two the user typed) or the sign the user chose for it white, the sign's box and line
  // by the mark's size (`glyphWeight`); an emoji the user chose stands on a tint of the colour
  // instead. A Git profile is a ring, a browser profile and a project rounded squares: the kinds
  // differ by shape (`ProfileRing`, `BrowserProfileMark`, `ProjectMark`). The colour is data and the
  // same in both themes (`identityMark` gives the stops; only #rrggbb reaches the style). The letter
  // is drawn, not text, so a menu's type-ahead finds a row by its name.
  import { identityMark } from '$lib/identity';
  import { cn } from '$lib/utils';
  import { markFace } from './mark';
  import { named } from './tip';
  import type { AccountAvatarProps } from './types';

  let {
    letter,
    color,
    glyph,
    emoji,
    letters,
    size = 20,
    label,
    class: className,
    ...rest
  }: AccountAvatarProps = $props();

  /** The emoji whose picture did not load. */
  let broken = $state<string | null>(null);
  let fill = $derived(identityMark(color).fill);
  let face = $derived(
    markFace({ glyph, emoji, letters, fallback: [...letter][0] ?? '?', size, broken: broken === emoji }),
  );
</script>

<span
  {...named(label)}
  {...rest}
  class={cn(
    'inline-grid shrink-0 place-items-center rounded-full leading-none font-semibold select-none',
    face.kind === 'emoji' ? 'identity-plate' : 'identity-fill',
    face.kind === 'letters' && 'before:content-[attr(data-letters)]',
    className,
  )}
  style:width="{size}px"
  style:height="{size}px"
  style:font-size="{face.fontSize}px"
  style:--glyph-line="{face.line}px"
  style:--glyph-nudge={face.nudge}
  style:--fill-from={fill[0]}
  style:--fill-mid={fill[1]}
  style:--fill-to={fill[2]}
  data-identity
  data-letters={face.kind === 'letters' ? face.letters : undefined}
  data-glyph={face.kind === 'glyph' ? glyph : undefined}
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
</span>
