<script lang="ts">
  // A browser profile: a soft tab of its colour, a half circle at the top on a nearly square foot,
  // with the first letter of its name or the sign the user chose for it. An AI account is a soft
  // circle, a Git profile a ring and a project a rounded square: the kinds differ by shape. Drawn, not
  // text, as in `AccountAvatar`, with the same tints.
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
  /** The tab: its top corners make a half circle, its foot's are nearly square, px. */
  let corners = $derived(
    `${size / 2}px ${size / 2}px ${Math.round(size * 0.15)}px ${Math.round(size * 0.15)}px`,
  );
  let Icon = $derived(glyphIcon(glyph));
</script>

<span
  {...named(alone ? label : undefined)}
  {...rest}
  class={cn(
    'identity-soft inline-grid shrink-0 place-items-center leading-none font-semibold select-none',
    !Icon && 'before:content-[attr(data-letters)]',
    className,
  )}
  style:width="{size}px"
  style:height="{size}px"
  style:border-radius={corners}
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
