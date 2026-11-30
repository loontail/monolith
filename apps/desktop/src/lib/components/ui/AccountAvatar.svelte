<script lang="ts">
  // An AI account: a circle filled with a diagonal of two tones of its colour, its first letter or
  // the sign the user chose for it white, the sign's box and line by the mark's size (`glyphWeight`).
  // A Git profile is a ring, a browser profile and a project rounded squares: the kinds differ by
  // shape (`ProfileRing`, `BrowserProfileMark`, `ProjectMark`). The colour is data and the same in
  // both themes (`identityMark` gives the stops; only #rrggbb reaches the style). The letter is
  // drawn, not text, so a menu's type-ahead finds a row by its name.
  import { identityMark } from '$lib/identity';
  import { cn } from '$lib/utils';
  import { glyphIcon, glyphNudge, glyphWeight } from './glyphs';
  import { named } from './tip';
  import type { AccountAvatarProps } from './types';

  let { letter, color, glyph, size = 20, label, class: className, ...rest }: AccountAvatarProps = $props();

  let fill = $derived(identityMark(color).fill);
  let Icon = $derived(glyphIcon(glyph));
  let weight = $derived(glyphWeight(size));
</script>

<span
  {...named(label)}
  {...rest}
  class={cn(
    'identity-fill inline-grid shrink-0 place-items-center rounded-full leading-none font-semibold select-none',
    !Icon && 'before:content-[attr(data-letters)]',
    className,
  )}
  style:width="{size}px"
  style:height="{size}px"
  style:font-size="{weight.letter}px"
  style:--glyph-line="{weight.line}px"
  style:--glyph-nudge={glyphNudge(glyph, weight.box)}
  style:--fill-from={fill[0]}
  style:--fill-mid={fill[1]}
  style:--fill-to={fill[2]}
  data-identity
  data-letters={Icon ? undefined : ([...letter][0] ?? '?')}
  data-glyph={Icon ? glyph : undefined}
>
  {#if Icon}<Icon size={weight.box} />{/if}
</span>
