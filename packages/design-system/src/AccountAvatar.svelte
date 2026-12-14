<script lang="ts">
  // An AI account: a circle, a light pastel tile of its colour, with its first letter (or the one or
  // two the user typed), the sign or the emoji the user chose for it; the letter and the sign in a
  // deep shade of the colour, the sign's box and line by the mark's size (`glyphWeight`). A Git
  // profile is a ring, a browser profile and a project rounded squares: the kinds differ by shape
  // (`ProfileRing`, `BrowserProfileMark`, `ProjectMark`). The colour is data (`identityMark` gives the
  // tile by theme; only #rrggbb reaches the style). The letter is drawn, not text, so a menu's
  // type-ahead finds a row by its name.
  import { identityMark } from './base/identity';
  import { cn } from './base/utils';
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
  let mark = $derived(identityMark(color));
  let face = $derived(
    markFace({ glyph, emoji, letters, fallback: [...letter][0] ?? '?', size, broken: broken === emoji }),
  );
</script>

<span
  {...named(label)}
  {...rest}
  class={cn(
    'identity-tile inline-grid shrink-0 place-items-center rounded-full leading-font font-semibold select-none',
    face.kind === 'letters' && 'before:content-[attr(data-letters)]',
    className,
  )}
  style:width="{size}px"
  style:height="{size}px"
  style:font-size="{face.fontSize}px"
  style:--glyph-line="{face.line}px"
  style:--glyph-nudge={face.nudge}
  style:--tile-from-light={mark.tile.light.from}
  style:--tile-to-light={mark.tile.light.to}
  style:--tile-from-dark={mark.tile.dark.from}
  style:--tile-to-dark={mark.tile.dark.to}
  style:--tile-ink={mark.sign}
  style:--tile-edge={mark.edge}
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
