<script lang="ts">
  // A head's path of names on one line and one baseline, of the head's size: a view's name and what
  // it shows ("Changes / atlas", "Context / Loaded"), the steps of a path ("crates › runtime › src").
  // Its steps are `Crumb`s; nothing stands between two but the separator, as far from the ink of the
  // one as from the ink of the other (crumbs.ts).
  import { cn } from '$lib/utils';
  import { centreSeparators } from './crumbs';
  import type { CrumbsProps } from './types';

  let { class: className, children, ...rest }: CrumbsProps = $props();
</script>

<span {...rest} class={cn('flex min-w-0 items-baseline', className)} data-crumbs {@attach centreSeparators}>
  {@render children()}
</span>
