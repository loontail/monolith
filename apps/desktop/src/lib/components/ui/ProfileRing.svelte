<script lang="ts">
  // A Git profile, or an author: initials in a ring of its colour (design-system.md 2.10). Drawn,
  // not text, as in `AccountAvatar`. Two wide letters are narrowed to the ring.
  import { safeColor } from '$lib/identity';
  import { cn } from '$lib/utils';
  import { letterWidth } from './letters';
  import { named } from './tip';
  import type { ProfileRingProps } from './types';

  let { initials, color, size = 20, label, class: className, ...rest }: ProfileRingProps = $props();

  let text = $derived(size >= 44 ? 18 : 12);
  let letters = $derived([...initials].slice(0, 2));
  let fit = $derived(
    // They may touch the ring, not leave it.
    Math.min(1, (size - 2) / (letters.reduce((sum, letter) => sum + letterWidth(letter), 0) * text || 1)),
  );
</script>

<span
  {...named(label)}
  {...rest}
  class={cn(
    'inline-flex shrink-0 items-center justify-center rounded-full border-2 leading-none font-semibold tracking-[-0.02em] whitespace-nowrap text-fg select-none before:content-[attr(data-letters)]',
    fit < 1 && 'before:[transform:scaleX(var(--fit))]',
    className,
  )}
  style:width="{size}px"
  style:height="{size}px"
  style:border-color={safeColor(color, 'var(--line-strong)')}
  style:font-size="{text}px"
  style={fit < 1 ? `--fit: ${fit.toFixed(2)}` : undefined}
  data-identity
  data-letters={letters.join('')}
></span>
