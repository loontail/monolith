<script lang="ts">
  // A browser profile: a place, as a project is, so the same rounded square (its corners 28 % of its
  // side), filled as an AI account is, with the first letter of its name or the sign the user chose
  // for it, weighed by its size as the account's (`glyphWeight`). An AI account is a circle and a Git
  // profile a ring: who and where differ by shape; a browser profile and a project never stand in one
  // list. Drawn, not text, as in `AccountAvatar`, with the same fill.
  import { identityMark, initials } from '$lib/identity';
  import { cn } from '$lib/utils';
  import { glyphIcon, glyphNudge, glyphWeight } from './glyphs';
  import { named } from './tip';
  import type { BrowserProfileMarkProps } from './types';

  let {
    label,
    color,
    glyph,
    size = 20,
    alone = false,
    class: className,
    ...rest
  }: BrowserProfileMarkProps = $props();

  let fill = $derived(identityMark(color).fill);
  let Icon = $derived(glyphIcon(glyph));
  let weight = $derived(glyphWeight(size));
</script>

<span
  {...named(alone ? label : undefined)}
  {...rest}
  class={cn(
    'identity-fill inline-grid shrink-0 place-items-center leading-none font-semibold select-none',
    !Icon && 'before:content-[attr(data-letters)]',
    className,
  )}
  style:width="{size}px"
  style:height="{size}px"
  style:border-radius="{Math.round(size * 0.28)}px"
  style:font-size="{weight.letter}px"
  style:--glyph-line="{weight.line}px"
  style:--glyph-nudge={glyphNudge(glyph, weight.box)}
  style:--fill-from={fill[0]}
  style:--fill-mid={fill[1]}
  style:--fill-to={fill[2]}
  data-identity
  data-letters={Icon ? undefined : [...initials(label)][0]}
  data-glyph={Icon ? glyph : undefined}
>
  {#if Icon}<Icon size={weight.box} />{/if}
</span>
