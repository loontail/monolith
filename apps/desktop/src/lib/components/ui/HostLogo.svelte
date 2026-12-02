<script lang="ts">
  // A Git host by its own mark, in its own colour for the theme (`--host-*`; GitHub's is the
  // text's): GitHub, GitLab, Bitbucket. `tile`: on a 26 px square of the selected ground, as a
  // row's or a choice's leading mark; `plain`: in the colour of the words beside it (a filled button). Decoration unless it has a `label`: the host's name stands
  // beside it.
  import { cn } from '$lib/utils';
  import { HOST_MARKS } from './icons/hosts';
  import { named } from './tip';
  import type { HostLogoProps } from './types';

  let {
    kind,
    size = 16,
    tile = false,
    plain = false,
    label,
    class: className,
    ...rest
  }: HostLogoProps = $props();

  const TONE = { github: 'text-fg', gitlab: 'text-host-gitlab', bitbucket: 'text-host-bitbucket' } as const;
</script>

<span
  {...named(label)}
  {...rest}
  class={cn(
    'inline-flex shrink-0',
    tile && 'size-[26px] items-center justify-center bg-selected',
    !plain && TONE[kind],
    className,
  )}
  style:border-radius={tile ? '7px' : undefined}
  data-host-logo={kind}
>
  <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden="true">
    <path d={HOST_MARKS[kind]} />
  </svg>
</span>
