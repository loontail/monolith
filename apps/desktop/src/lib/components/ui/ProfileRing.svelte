<script lang="ts">
  // A Git profile, or an author: initials in a ring of 2 px of a diagonal of its colour, around a
  // tint of it, in a shade of it (`identityMark`: the tint and shade by theme). The same diagonal
  // fills an account (`AccountAvatar`): one is filled with it, the other ringed. Without a colour the
  // ring is the neutral one of a repository's own identity. Drawn, not text, as in `AccountAvatar`.
  // Two wide letters are narrowed to the ring.
  import { identityMark, safeColor } from '$lib/identity';
  import { cn } from '$lib/utils';
  import { ringFit } from './letters';
  import { named } from './tip';
  import type { ProfileRingProps } from './types';

  let { initials, color, size = 20, label, class: className, ...rest }: ProfileRingProps = $props();

  let text = $derived(size >= 44 ? 18 : 12);
  let letters = $derived([...initials].slice(0, 2));
  let fit = $derived(ringFit(letters, size, text));
  let mark = $derived(safeColor(color, '') === '' ? null : identityMark(color));
</script>

<span
  {...named(label)}
  {...rest}
  class={cn(
    'inline-flex shrink-0 items-center justify-center rounded-full leading-none font-semibold tracking-[-0.02em] whitespace-nowrap select-none before:content-[attr(data-letters)]',
    mark ? 'identity-ring' : 'border-2 border-line-strong text-fg',
    fit < 1 && 'before:[transform:scaleX(var(--fit))]',
    className,
  )}
  style:width="{size}px"
  style:height="{size}px"
  style:--ring-from={mark?.ring[0]}
  style:--ring-to={mark?.ring[1]}
  style:--ring-dark={mark?.inside.dark.ground}
  style:--ring-ink-dark={mark?.inside.dark.ink}
  style:--ring-light={mark?.inside.light.ground}
  style:--ring-ink-light={mark?.inside.light.ink}
  style:font-size="{text}px"
  style={fit < 1 ? `--fit: ${fit.toFixed(2)}` : undefined}
  data-identity
  data-letters={letters.join('')}
></span>
