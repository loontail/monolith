<script lang="ts" module>
  import { tv } from './tv';

  const look = tv({
    base: 'pill inline-flex h-5 max-w-[124px] min-w-0 shrink-0 items-center gap-1 border border-transparent px-1.5 text-caption leading-none whitespace-nowrap',
    variants: {
      kind: {
        head: 'bg-ref-head text-on-ref',
        local: 'bg-ref-local text-on-ref',
        worktree: 'bg-ref-worktree text-on-ref',
        remote: 'border-line-strong text-fg',
        tag: 'border-line-strong text-fg',
      },
    },
  });
</script>

<script lang="ts">
  // A branch or a tag at its commit: the branch that is checked out, a local
  // one, one checked out in another worktree, a remote one, a tag. A long name is cut. With `places`
  // a branch's marks say where it is: here, and on each remote (three at most).
  import { cn } from '$lib/utils';
  import { Branch, Check, Cloud, Folder, Laptop, Tag } from './icons';
  import { fullText } from './text';
  import type { IconComponent, RefPillProps } from './types';

  let { kind, name, places, class: className, ...rest }: RefPillProps = $props();
  const CLOUDS = 3;

  const ICONS: Readonly<Record<RefPillProps['kind'], IconComponent>> = {
    head: Check,
    local: Branch,
    worktree: Folder,
    remote: Cloud,
    tag: Tag,
  };
  let Icon = $derived(ICONS[kind]);
</script>

<span {...rest} class={cn(look({ kind }), className)} data-ref={kind}>
  {#if places}
    <span class="flex shrink-0 items-center gap-0.5" data-ref-places>
      {#if kind === 'head'}<Check size={12} />{/if}
      {#if places.local}{#if kind === 'worktree'}<Folder size={12} />{:else}<Laptop
            size={12}
            data-ref-place="local"
          />{/if}{/if}
      {#each { length: Math.min(CLOUDS, places.remotes) }, i (i)}<Cloud
          size={12}
          data-ref-place="remote"
        />{/each}
    </span>
  {:else}
    <Icon size={12} class="shrink-0" />
  {/if}
  <span class="min-w-0 truncate leading-[18px]" use:fullText>{name}</span>
</span>

<style>
  .pill {
    border-radius: var(--radius-xs);
  }
  .pill[data-ref='tag'] {
    border-radius: 10px;
  }
</style>
