<script lang="ts" module>
  import { tv } from './tv';

  const look = tv({
    base: 'pill inline-flex h-5 max-w-[124px] min-w-0 shrink-0 items-stretch overflow-hidden border border-transparent text-caption leading-none whitespace-nowrap',
    variants: {
      kind: {
        head: 'bg-ref-head font-semibold text-on-ref',
        local: 'bg-ref-local text-on-ref',
        worktree: 'bg-ref-worktree text-on-ref',
        remote: 'border-line-strong text-fg',
        tag: 'border-line-strong text-fg',
      },
    },
  });
</script>

<script lang="ts">
  // A branch or a tag at its commit, by its kind's colour and one mark: the branch that is checked
  // out (in bold), a local one, one checked out in another worktree (a folder with a branch, the
  // worktree's mark everywhere), a remote one, a tag. A long name
  // is cut. A branch's pill ends in how it stands with its upstream, on a darker ground: a cloud where
  // they are at one commit, else ↑ what there is to push and ↓ what there is to pull.
  import { cn } from '$lib/utils';
  import { Branch, Cloud, FolderGit2, GitCommitHorizontal, Tag } from './icons';
  import { fullText } from './text';
  import { tipProps } from './tip';
  import type { IconComponent, RefPillProps } from './types';

  let { kind, name, detached = false, sync, class: className, ...rest }: RefPillProps = $props();

  const ICONS: Readonly<Record<RefPillProps['kind'], IconComponent>> = {
    head: Branch,
    local: Branch,
    worktree: FolderGit2,
    remote: Cloud,
    tag: Tag,
  };
  let Icon = $derived(detached ? GitCommitHorizontal : ICONS[kind]);
</script>

<span {...rest} class={cn(look({ kind }), className)} data-ref={kind}>
  <span class="flex min-w-0 items-center gap-1 pr-1.5 pl-[5px]">
    <Icon
      size={12}
      class={cn('shrink-0', kind === 'remote' || kind === 'tag' ? 'text-muted' : 'opacity-85')}
    />
    <span class="min-w-0 truncate leading-[18px]" use:fullText>{name}</span>
  </span>
  {#if sync}
    <span
      {...tipProps({ text: sync.label })}
      class="flex shrink-0 items-center gap-[3px] bg-ref-tail px-[5px] tabular-nums"
      role="img"
      aria-label={sync.label}
      data-ref-sync={sync.ahead + sync.behind === 0 ? 'even' : `${sync.ahead} ${sync.behind}`}
    >
      {#if sync.ahead + sync.behind === 0}
        <Cloud size={12} />
      {:else}
        {#if sync.ahead > 0}<span>↑{sync.ahead}</span>{/if}
        {#if sync.behind > 0}<span>↓{sync.behind}</span>{/if}
      {/if}
    </span>
  {/if}
</span>

<style>
  .pill {
    border-radius: var(--radius-xs);
  }
  .pill[data-ref='tag'] {
    border-radius: 10px;
  }
</style>
