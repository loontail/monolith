<script lang="ts">
  // A browser profile: a place, as a project is, so the same rounded square (its corners 28 % of its
  // side), filled as an AI account is, with the first letter of its name (or the one or two the user
  // typed) or the sign the user chose for it, weighed by its size as the account's
  // (`glyphWeight`); an emoji stands on a tint of the colour instead. An AI account is a circle and
  // a Git profile a ring: who and where differ by shape; a browser profile and a project never stand
  // in one list. Drawn, not text, as in `AccountAvatar`, with the same fill.
  import { identityMark, initials } from '$lib/identity';
  import { cn } from '$lib/utils';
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
  let fill = $derived(identityMark(color).fill);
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
    'inline-grid shrink-0 place-items-center leading-none font-semibold select-none',
    face.kind === 'emoji' ? 'identity-plate' : 'identity-fill',
    face.kind === 'letters' && 'before:content-[attr(data-letters)]',
    className,
  )}
  style:width="{size}px"
  style:height="{size}px"
  style:border-radius="{Math.round(size * 0.28)}px"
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
