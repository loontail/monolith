<script lang="ts">
  // A repository's changes (W4-04; ide-layout.md §6.2): conflicts, staged and unstaged
  // files (untracked ones with them), each with its status letter and the agent mark for
  // files the chat in view changed. A click opens the file's diff; + stages and − unstages
  // it, and the group headers stage or unstage them all, each on that click.
  import Bot from '@lucide/svelte/icons/bot';
  import FileText from '@lucide/svelte/icons/file-text';
  import Minus from '@lucide/svelte/icons/minus';
  import Plus from '@lucide/svelte/icons/plus';
  import { git } from '$lib/git';
  import type { Repo } from '$lib/git/compat';
  import { dirName, fileName, groupChanges, type Change, type ChangeGroup } from '$lib/git/model';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';

  let {
    projectId,
    repo,
    onopen,
    selected = null,
    marked = new Set<string>(),
    indent = 0,
  }: {
    projectId: string;
    repo: Repo;
    onopen: (change: Change, keep: boolean) => void;
    /** `group:path` of the change on screen. */
    selected?: string | null;
    /** Lowercased paths, relative to the repository, the chat in view changed. */
    marked?: ReadonlySet<string>;
    indent?: number;
  } = $props();
  const t = i18n.t;

  /** Rows a group shows; the rest are counted. */
  const CAP = 400;
  let groups = $derived(groupChanges(repo.status?.files ?? []));
  let busy = $derived(git.busy[repo.id] === true);
  let hidden = $derived(Math.max(0, (repo.status?.total ?? 0) - (repo.status?.files.length ?? 0)));

  const titles: Record<ChangeGroup, MessageKey> = {
    conflict: 'git.changes.conflicts',
    staged: 'git.changes.staged',
    unstaged: 'git.changes.unstaged',
  };
  const tone: Record<string, string> = {
    M: 'text-state-attention',
    A: 'text-state-done',
    U: 'text-state-done',
    D: 'text-state-error',
    R: 'text-[var(--syn-title)]',
    C: 'text-[var(--syn-title)]',
    '!': 'text-state-error',
  };

  function all(group: ChangeGroup): void {
    const paths = groups[group].map((c) => c.path);
    if (paths.length === 0) return;
    if (group === 'staged') void git.unstage(projectId, repo, paths);
    else void git.stage(projectId, repo, paths);
  }

  function one(change: Change): void {
    if (change.group === 'staged') void git.unstage(projectId, repo, [change.path]);
    else void git.stage(projectId, repo, [change.path]);
  }
</script>

{#snippet group(kind: ChangeGroup)}
  {@const list = groups[kind]}
  {#if list.length > 0 || (kind !== 'conflict' && (kind === 'unstaged' || groups.staged.length > 0))}
    <div
      class="group/head flex h-6 items-center gap-1 pr-1 text-[11.5px] text-faint"
      style:padding-left="{10 + indent}px"
    >
      <span class="min-w-0 flex-1 truncate">
        {t(titles[kind])} <span class="tabular-nums">{list.length}</span>
      </span>
      {#if kind !== 'conflict' && list.length > 0}
        <button
          type="button"
          class="grid size-5 place-items-center rounded-[4px] opacity-0 group-hover/head:opacity-100 hover:bg-hover hover:text-foreground focus-visible:opacity-100 disabled:opacity-30"
          aria-label={kind === 'staged' ? t('git.changes.unstageAll') : t('git.changes.stageAll')}
          title={kind === 'staged' ? t('git.changes.unstageAll') : t('git.changes.stageAll')}
          disabled={busy}
          onclick={() => all(kind)}
          data-git-all={kind}
        >
          {#if kind === 'staged'}<Minus class="size-3" />{:else}<Plus class="size-3" />{/if}
        </button>
      {/if}
    </div>
    {#each list.slice(0, CAP) as change (`${kind}:${change.path}`)}
      {@const key = `${kind}:${change.path}`}
      <div
        class={cn(
          'group/row flex h-[22px] items-center gap-1.5 pr-1 text-[12px] hover:bg-hover',
          selected === key && 'bg-selected',
        )}
        style:padding-left="{14 + indent}px"
        data-git-change={change.path}
        data-git-group={kind}
      >
        <button
          type="button"
          class="flex h-full min-w-0 flex-1 items-center gap-1.5 text-left outline-none focus-visible:underline"
          title={change.from ? `${change.from} → ${change.path}` : change.path}
          onclick={(e) => onopen(change, e.ctrlKey || e.metaKey)}
          ondblclick={() => onopen(change, true)}
        >
          <FileText class="size-3.5 shrink-0 text-faint" />
          <span class="shrink-0 truncate text-body">{fileName(change.path)}</span>
          <span class="min-w-0 truncate text-[11px] text-faint">{dirName(change.path)}</span>
        </button>
        {#if marked.has(change.path.toLowerCase())}
          <span
            class="shrink-0 text-faint"
            title={t('git.changes.byChat')}
            aria-label={t('git.changes.byChat')}
          >
            <Bot class="size-3" />
          </span>
        {/if}
        {#if kind !== 'conflict'}
          <button
            type="button"
            class="grid size-5 shrink-0 place-items-center rounded-[4px] text-faint opacity-0 group-hover/row:opacity-100 hover:bg-hover hover:text-foreground focus-visible:opacity-100 disabled:opacity-30"
            aria-label={kind === 'staged'
              ? t('git.changes.unstage', { name: fileName(change.path) })
              : t('git.changes.stage', { name: fileName(change.path) })}
            disabled={busy}
            onclick={() => one(change)}
            data-git-toggle={kind}
          >
            {#if kind === 'staged'}<Minus class="size-3" />{:else}<Plus class="size-3" />{/if}
          </button>
        {/if}
        <span
          class={cn(
            'w-3 shrink-0 text-center font-mono text-[11px] font-semibold',
            tone[change.letter] ?? 'text-faint',
          )}
          title={change.untracked ? t('git.changes.untracked') : undefined}
        >
          {change.letter}
        </span>
      </div>
    {/each}
    {#if list.length > CAP}
      <p class="h-6 text-[11.5px] leading-6 text-faint" style:padding-left="{14 + indent}px">
        {t('git.changes.more', { count: list.length - CAP })}
      </p>
    {/if}
  {/if}
{/snippet}

<div class="flex flex-col" data-git-changes={repo.id}>
  {@render group('conflict')}
  {@render group('staged')}
  {@render group('unstaged')}
  {#if hidden > 0}
    <p class="h-6 text-[11.5px] leading-6 text-faint" style:padding-left="{14 + indent}px">
      {t('git.changes.hidden', { count: hidden })}
    </p>
  {/if}
</div>
