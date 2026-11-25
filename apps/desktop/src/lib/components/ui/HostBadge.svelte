<script lang="ts">
  // A Git host by its letter (`hostLetter` in lib/identity.ts): there are no host logos. Drawn, not
  // text, as in `AccountAvatar`.
  import { cn } from '$lib/utils';
  import { named } from './tip';
  import type { HostBadgeProps } from './types';

  let { letter, size = 26, label, class: className, ...rest }: HostBadgeProps = $props();
</script>

<span
  {...named(label)}
  {...rest}
  class={cn(
    'inline-grid shrink-0 place-items-center border border-transparent bg-selected leading-none font-bold text-fg select-none before:content-[attr(data-letters)]',
    className,
  )}
  style:width="{size}px"
  style:height="{size}px"
  style:border-radius="{size === 32 ? 8 : 7}px"
  style:font-size="{size === 32 ? 14 : 12}px"
  data-letters={[...letter][0] ?? '?'}
></span>
