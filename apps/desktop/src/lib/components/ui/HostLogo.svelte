<script lang="ts">
  // A Git host by its own mark, in its own colour for the theme (`--host-*`; GitHub's is the
  // text's). Azure DevOps and a host of no kind have no free mark: a plain cloud stands for them.
  // Decoration unless it has a `label`: the host's name stands beside it.
  import { cn } from '$lib/utils';
  import { Cloud } from './icons';
  import { HOST_MARKS, hostMark } from './icons/hosts';
  import { named } from './tip';
  import type { HostLogoProps } from './types';

  let { kind, flavour = null, size = 16, label, class: className, ...rest }: HostLogoProps = $props();

  let mark = $derived(hostMark(kind, flavour));
  const TONE = {
    github: 'text-fg',
    gitlab: 'text-host-gitlab',
    gitea: 'text-host-gitea',
    forgejo: 'text-host-forgejo',
    bitbucket: 'text-host-bitbucket',
  } as const;
</script>

<span
  {...named(label)}
  {...rest}
  class={cn('inline-flex shrink-0', mark ? TONE[mark] : 'text-muted', className)}
  data-host-logo={mark ?? 'plain'}
>
  {#if mark}
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden="true">
      <path d={HOST_MARKS[mark]} />
    </svg>
  {:else}
    <Cloud {size} />
  {/if}
</span>
