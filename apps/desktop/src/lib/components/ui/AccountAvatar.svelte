<script lang="ts">
  // An AI account: a soft circle of its colour with its first letter or the sign the user chose for
  // it in a shade of that colour. A Git profile is a ring, a browser profile a tab: the kinds of
  // profile differ by shape (`BrowserProfileMark`). The colour is data and the same in both themes
  // (`softMark` gives each theme's tint and shade; only #rrggbb reaches the style). The letter is
  // drawn, not text, so a menu's type-ahead finds a row by its name.
  import { softMark } from '$lib/identity';
  import { cn } from '$lib/utils';
  import { glyphIcon, glyphSize } from './glyphs';
  import { named } from './tip';
  import type { AccountAvatarProps } from './types';

  let { letter, color, glyph, size = 20, label, class: className, ...rest }: AccountAvatarProps = $props();

  let mark = $derived(softMark(color));
  let Icon = $derived(glyphIcon(glyph));
</script>

<span
  {...named(label)}
  {...rest}
  class={cn(
    'identity-soft inline-grid shrink-0 place-items-center rounded-full leading-none font-semibold select-none',
    !Icon && 'before:content-[attr(data-letters)]',
    className,
  )}
  style:width="{size}px"
  style:height="{size}px"
  style:font-size="{size >= 44 ? 18 : size >= 34 ? 14 : 12}px"
  style:--mark-dark={mark.dark.ground}
  style:--mark-ink-dark={mark.dark.ink}
  style:--mark-light={mark.light.ground}
  style:--mark-ink-light={mark.light.ink}
  data-identity
  data-letters={Icon ? undefined : ([...letter][0] ?? '?')}
  data-glyph={Icon ? glyph : undefined}
>
  {#if Icon}<Icon size={glyphSize(size)} />{/if}
</span>
