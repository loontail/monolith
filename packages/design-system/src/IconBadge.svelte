<script lang="ts">
  // An icon in a round frame of the line's colour, 28 px, between two things it relates (the arrow
  // from one account to the other in a move). It only shows: a control with an icon is `IconButton`.
  import { cn } from './base/utils';
  import { named } from './tip';
  import type { IconBadgeProps } from './types';

  let { icon: Icon, label, class: className, ...rest }: IconBadgeProps = $props();
</script>

<span
  {...named(label)}
  {...rest}
  class={cn(
    'inline-grid size-7 shrink-0 place-items-center rounded-full border border-line text-muted',
    className,
  )}
>
  <Icon size={16} />
</span>
