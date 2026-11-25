<script lang="ts">
  // A browser profile: the first letter of its name on its colour, in a circle (browser.md 0.1). An
  // AI account is a square, a Git profile a ring: the three kinds of profile differ by shape. Drawn,
  // not text, as in `AccountAvatar`, with the same letters on the same colours.
  import { identityColor, initials, inkOn, letterGround } from '$lib/identity';
  import { cn } from '$lib/utils';
  import { named } from './tip';
  import type { BrowserProfileMarkProps } from './types';

  let {
    label,
    color,
    size = 20,
    alone = false,
    class: className,
    ...rest
  }: BrowserProfileMarkProps = $props();

  let ground = $derived(letterGround(identityColor(color)));
</script>

<span
  {...named(alone ? label : undefined)}
  {...rest}
  class={cn(
    'inline-grid shrink-0 place-items-center rounded-full leading-none font-bold select-none before:content-[attr(data-letters)]',
    className,
  )}
  style:width="{size}px"
  style:height="{size}px"
  style:font-size="12px"
  style:background={ground}
  style:color={inkOn(ground)}
  data-identity
  data-letters={[...initials(label)][0]}
></span>
