<script lang="ts">
  // A browser profile: a soft circle of its colour with the first letter of its name, or the sign
  // the user chose for it. An AI account is a rounded square, a Git profile a ring: the three kinds
  // of profile differ by shape. Drawn, not text, as in `AccountAvatar`, with the same tints.
  import { initials, softMark } from '$lib/identity';
  import { cn } from '$lib/utils';
  import { glyphIcon, glyphSize } from './glyphs';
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

  let mark = $derived(softMark(color));
  let Icon = $derived(glyphIcon(glyph));
</script>

<span
  {...named(alone ? label : undefined)}
  {...rest}
  class={cn(
    'identity-soft inline-grid shrink-0 place-items-center rounded-full leading-none font-semibold select-none',
    !Icon && 'before:content-[attr(data-letters)]',
    className,
  )}
  style:width="{size}px"
  style:height="{size}px"
  style:font-size="12px"
  style:--mark-dark={mark.dark.ground}
  style:--mark-ink-dark={mark.dark.ink}
  style:--mark-light={mark.light.ground}
  style:--mark-ink-light={mark.light.ink}
  data-identity
  data-letters={Icon ? undefined : [...initials(label)][0]}
  data-glyph={Icon ? glyph : undefined}
>
  {#if Icon}<Icon size={glyphSize(size)} />{/if}
</span>
