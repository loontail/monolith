<script lang="ts">
  // The rows that hang off the row above: no line between them and it.
  import { cn } from './base/utils';
  import type { KidListProps } from './types';

  let { class: className, children, ...rest }: KidListProps = $props();
</script>

<div data-attached class={cn('grid grid-cols-[minmax(0,1fr)] pb-1.5', className)} {...rest}>
  {@render children()}
</div>
