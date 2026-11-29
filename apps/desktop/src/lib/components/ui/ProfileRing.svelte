<script lang="ts">
  // A Git profile, or an author: initials in a ring of a diagonal of its colour, around a tint of
  // it, in a shade of it (`identityMark`: the tint and shade by theme). The same diagonal fills an
  // account (`AccountAvatar`): one is filled with it, the other ringed. Without a colour the ring is
  // the neutral one of a repository's own identity. Drawn, not text, as in `AccountAvatar`. Up to
  // 20 px the ring is 1.5 px and holds one letter, from 24 px 2 px and two; the letters grow with
  // the ring. Two wide letters are narrowed to it.
  import { identityMark, safeColor } from '$lib/identity';
  import { cn } from '$lib/utils';
  import { ringFit } from './letters';
  import { named } from './tip';
  import type { ProfileRingProps } from './types';

  /** The largest ring that is small. */
  const SMALL = 20;
  /** The letters' size from a ring's size on, px; else 12, the least text of the app. */
  const LETTER: readonly (readonly [number, number])[] = [
    [44, 18],
    [34, 14],
  ];

  let { initials, color, size = 20, label, class: className, ...rest }: ProfileRingProps = $props();

  /** A small ring: a thinner line and one letter. */
  let small = $derived(size <= SMALL);
  let text = $derived(LETTER.find(([from]) => size >= from)?.[1] ?? 12);
  let letters = $derived([...initials].slice(0, small ? 1 : 2));
  let fit = $derived(ringFit(letters, size, text));
  let mark = $derived(safeColor(color, '') === '' ? null : identityMark(color));
</script>

<span
  {...named(label)}
  {...rest}
  class={cn(
    'inline-flex shrink-0 items-center justify-center rounded-full leading-none font-semibold tracking-[-0.02em] whitespace-nowrap select-none before:content-[attr(data-letters)]',
    mark ? 'identity-ring' : cn('border-line-strong text-fg', small ? 'border-[1.5px]' : 'border-2'),
    fit < 1 && 'before:[transform:scaleX(var(--fit))]',
    className,
  )}
  style:width="{size}px"
  style:height="{size}px"
  style:--rim-width={mark && small ? '1.5px' : undefined}
  style:--rim-from={mark?.ring[0]}
  style:--rim-to={mark?.ring[1]}
  style:--rim-dark={mark?.inside.dark.ground}
  style:--rim-ink-dark={mark?.inside.dark.ink}
  style:--rim-light={mark?.inside.light.ground}
  style:--rim-ink-light={mark?.inside.light.ink}
  style:font-size="{text}px"
  style={fit < 1 ? `--fit: ${fit.toFixed(2)}` : undefined}
  data-identity
  data-letters={letters.join('')}
></span>
