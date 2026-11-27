<script lang="ts">
  // An AI account: its letter on its colour, in a square (design-system.md 2.10; C5, C7). The
  // colour is data and the same in both themes; only #rrggbb reaches the style, a little darker
  // where no letter would read on it (a stored teal of the rings). The letter is drawn, not text, so
  // a menu's type-ahead finds a row by its name.
  import { identityColor, inkOn, letterGround } from '$lib/identity';
  import { cn } from '$lib/utils';
  import { named } from './tip';
  import type { AccountAvatarProps } from './types';

  let { letter, color, size = 20, label, class: className, ...rest }: AccountAvatarProps = $props();

  let ground = $derived(letterGround(identityColor(color)));
</script>

<span
  {...named(label)}
  {...rest}
  class={cn(
    'inline-grid shrink-0 place-items-center leading-none font-bold select-none before:content-[attr(data-letters)]',
    size >= 34 ? 'rounded-md' : 'rounded-sm',
    className,
  )}
  style:width="{size}px"
  style:height="{size}px"
  style:font-size="{size >= 44 ? 18 : size >= 34 ? 14 : 12}px"
  style:background={ground}
  style:color={inkOn(ground)}
  data-identity
  data-letters={[...letter][0] ?? '?'}
></span>
