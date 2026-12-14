<script lang="ts">
  // A browser profile: a place, as a project is, so the same rounded square (its corners 28 % of its
  // side), the pastel tile of its colour an AI account has, with the first letter of its name (or the
  // one or two the user typed), the sign or the emoji the user chose for it, the sign weighed by its
  // size as the account's (`glyphWeight`). An AI account is a circle and a Git profile a ring: who
  // and where differ by shape; a browser profile and a project never stand in one list. Drawn, not
  // text, as in `AccountAvatar`, with the same tile.
  import { identityMark, initials } from './base/identity';
  import { cn } from './base/utils';
  import { markFace } from './mark';
  import { named } from './tip';
  import type { BrowserProfileMarkProps } from './types';

  let {
    label,
    color,
    glyph,
    emoji,
    letters,
    size = 20,
    alone = false,
    class: className,
    ...rest
  }: BrowserProfileMarkProps = $props();

  /** The emoji whose picture did not load. */
  let broken = $state<string | null>(null);
  let mark = $derived(identityMark(color));
  let face = $derived(
    markFace({
      glyph,
      emoji,
      letters,
      fallback: [...initials(label)][0] ?? '?',
      size,
      broken: broken === emoji,
    }),
  );
</script>

<span
  {...named(alone ? label : undefined)}
  {...rest}
  class={cn(
    'identity-tile inline-grid shrink-0 place-items-center leading-font font-semibold select-none',
    face.kind === 'letters' && 'before:content-[attr(data-letters)]',
    className,
  )}
  style:width="{size}px"
  style:height="{size}px"
  style:border-radius="{Math.round(size * 0.28)}px"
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
