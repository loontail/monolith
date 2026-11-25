<script lang="ts">
  // A repository's branches, remote-tracking branches, tags and worktrees in its Git tab
  // (W4-04). A click shows the ref's commit in the graph; a local branch that is not checked
  // out offers "Switch to" (after a confirm while the tree has changes); a worktree opens
  // its own tab. Sections fold.
  import ArrowDown from '@lucide/svelte/icons/arrow-down';
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import Check from '@lucide/svelte/icons/check';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Cloud from '@lucide/svelte/icons/cloud';
  import FolderGit2 from '@lucide/svelte/icons/folder-git-2';
  import GitBranch from '@lucide/svelte/icons/git-branch';
  import Tag from '@lucide/svelte/icons/tag';
  import type { Component } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import type { GitRef, Repo } from '$lib/git/compat';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import { kindLabel } from './labels';

  let {
    refs,
    worktrees,
    busy,
    onshow,
    onswitch,
    onopen,
  }: {
    refs: GitRef[];
    /** The repository's other checkouts (its worktrees, or its main checkout and siblings). */
    worktrees: Repo[];
    busy: boolean;
    onshow: (commit: string) => void;
    onswitch: (branch: string) => void;
    onopen: (repo: Repo) => void;
  } = $props();
  const t = i18n.t;

  const folded = new SvelteSet<string>(['remote', 'tag']);
  let sections = $derived<
    { id: 'branch' | 'remote' | 'tag'; label: MessageKey; icon: Component; list: GitRef[] }[]
  >([
    {
      id: 'branch',
      label: 'git.refs.branches',
      icon: GitBranch,
      list: refs.filter((r) => r.kind === 'branch'),
    },
    { id: 'remote', label: 'git.refs.remotes', icon: Cloud, list: refs.filter((r) => r.kind === 'remote') },
    { id: 'tag', label: 'git.refs.tags', icon: Tag, list: refs.filter((r) => r.kind === 'tag').reverse() },
  ]);

  function toggle(id: string): void {
    if (folded.has(id)) folded.delete(id);
    else folded.add(id);
  }
</script>

{#snippet heading(id: string, label: string, count: number)}
  <button
    type="button"
    class="flex h-6 w-full items-center gap-1 pl-1.5 text-left text-[11.5px] text-faint hover:text-muted-foreground"
    aria-expanded={!folded.has(id)}
    onclick={() => toggle(id)}
  >
    {#if folded.has(id)}<ChevronRight class="size-3" />{:else}<ChevronDown class="size-3" />{/if}
    {label} <span class="tabular-nums">{count}</span>
  </button>
{/snippet}

<div class="flex flex-col pb-2" data-git-refs>
  {#each sections as section (section.id)}
    {#if section.list.length > 0}
      {@render heading(section.id, t(section.label), section.list.length)}
      {#if !folded.has(section.id)}
        {#each section.list.slice(0, 300) as r (r.name)}
          {@const Icon = section.icon}
          <div class="group/ref flex h-[22px] items-center gap-1.5 pr-1.5 pl-5 text-[12px] hover:bg-hover">
            <button
              type="button"
              class="flex h-full min-w-0 flex-1 items-center gap-1.5 text-left"
              title={r.upstream ? `${r.short} → ${r.upstream}` : r.short}
              onclick={() => onshow(r.commit)}
              data-git-branch={r.short}
            >
              {#if r.head}<Check class="size-3 shrink-0 text-foreground" />{:else}<Icon
                  class="size-3 shrink-0 text-faint"
                />{/if}
              <span
                class={cn(
                  'truncate font-mono text-[11.5px]',
                  r.head ? 'font-semibold text-foreground' : 'text-body',
                )}
              >
                {r.short}
              </span>
              {#if r.ahead > 0}<span class="flex shrink-0 items-center text-[11px] text-[var(--syn-title)]">
                  <ArrowUp class="size-2.5" />{r.ahead}
                </span>{/if}
              {#if r.behind > 0}<span class="flex shrink-0 items-center text-[11px] text-muted-foreground">
                  <ArrowDown class="size-2.5" />{r.behind}
                </span>{/if}
              {#if r.gone}<span class="shrink-0 text-[11px] text-faint">{t('git.refs.gone')}</span>{/if}
            </button>
            {#if section.id === 'branch' && !r.head && !r.worktree}
              <button
                type="button"
                class="shrink-0 rounded-[4px] px-1 text-[11px] text-faint opacity-0 group-hover/ref:opacity-100 hover:bg-hover hover:text-foreground focus-visible:opacity-100 disabled:opacity-30"
                disabled={busy}
                onclick={() => onswitch(r.short)}
                data-git-switch={r.short}
              >
                {t('git.refs.switch')}
              </button>
            {:else if section.id === 'branch' && !r.head && r.worktree}
              <span class="shrink-0 text-[10.5px] text-faint" title={r.worktree}>
                {t('git.refs.inWorktree')}
              </span>
            {/if}
          </div>
        {/each}
      {/if}
    {/if}
  {/each}
  {#if worktrees.length > 0}
    {@render heading('worktree', t('git.refs.worktrees'), worktrees.length)}
    {#if !folded.has('worktree')}
      {#each worktrees as w (w.id)}
        <button
          type="button"
          class="flex h-[22px] w-full min-w-0 items-center gap-1.5 pr-1.5 pl-5 text-left text-[12px] hover:bg-hover"
          title={w.path}
          onclick={() => onopen(w)}
          data-git-worktree-tab={w.name}
        >
          <FolderGit2 class="size-3 shrink-0 text-faint" />
          <span class="shrink-0 truncate font-mono text-[11.5px] text-body">
            {w.status?.branch ?? w.name}
          </span>
          <span class="min-w-0 truncate text-[11px] text-faint">
            {w.worktree?.chats[0]?.title || kindLabel(w, t) || w.name}
          </span>
        </button>
      {/each}
    {/if}
  {/if}
</div>
