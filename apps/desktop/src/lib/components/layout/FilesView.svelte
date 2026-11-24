<script lang="ts">
  // The context panel's Files view (W3-13 phase B over W3-06a's listing; W3-14 adds file
  // operations): the project's folder or one of its worktrees (the chat's own worktree
  // first), a lazy tree with ignored entries dimmed and the files this chat changed
  // marked. A click opens a preview tab, a double click keeps it. Reads only.
  import Bot from '@lucide/svelte/icons/bot';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import FileText from '@lucide/svelte/icons/file-text';
  import FolderGit2 from '@lucide/svelte/icons/folder-git-2';
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import { SvelteMap, SvelteSet } from 'svelte/reactivity';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { FsEntry, RootInfo, WsScope } from '$lib/ipc/bindings';
  import { layout, sessions, worktrees } from '$lib/stores';
  import { cn } from '$lib/utils';
  import { workspace } from '$lib/workspace';
  import { openTarget } from '$lib/workspace/open';
  import IconButton from '../IconButton.svelte';
  import type { ProjectViewProps } from './project-views';

  let { projectId, chat }: ProjectViewProps = $props();
  const t = i18n.t;

  interface Folder {
    status: 'loading' | 'ok' | 'failed';
    entries: FsEntry[];
    truncated: boolean;
  }

  let scope = $derived<WsScope>({ kind: 'project', id: projectId });
  let roots = $state<RootInfo[] | null>(null);
  let failed = $state(false);
  let chosen = $state<string | null>(null);
  const folders = new SvelteMap<string, Folder>();
  const open = new SvelteSet<string>();

  // The chat's worktree, when it runs in one, is the folder shown first.
  let chatWorktree = $derived(
    chat?.session.worktreeId ? worktrees.get(chat.session.worktreeId)?.path : undefined,
  );
  let root = $derived.by(() => {
    if (!roots?.length) return null;
    const byPath = (p: string | undefined | null) =>
      roots?.find((r) => r.path.toLowerCase() === p?.toLowerCase());
    return (
      byPath(chosen) ?? byPath(chatWorktree) ?? roots.find((r) => r.kind === 'project') ?? roots[0] ?? null
    );
  });

  async function loadRoots(): Promise<void> {
    roots = null;
    failed = false;
    folders.clear();
    open.clear();
    try {
      const listed = await workspace.wsRoots({ kind: 'project', id: projectId });
      if (listed.status === 'ok') roots = listed.data.filter((r) => !r.isFile);
      else failed = true;
    } catch {
      failed = true;
    }
  }

  $effect(() => {
    void projectId;
    chosen = null;
    void loadRoots();
  });

  async function list(path: string): Promise<void> {
    const at = root;
    if (!at) return;
    folders.set(path, { status: 'loading', entries: [], truncated: false });
    try {
      const listed = await workspace.fsList(at.id, path);
      if (root?.id !== at.id) return;
      folders.set(
        path,
        listed.status === 'ok'
          ? { status: 'ok', entries: sorted(listed.data.entries), truncated: listed.data.truncated }
          : { status: 'failed', entries: [], truncated: false },
      );
    } catch {
      folders.set(path, { status: 'failed', entries: [], truncated: false });
    }
  }

  const sorted = (entries: FsEntry[]) =>
    [...entries].sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name));

  // A new root lists its top level.
  $effect(() => {
    const id = root?.id;
    if (!id) return;
    folders.clear();
    open.clear();
    void list('');
  });

  function toggle(path: string): void {
    if (open.has(path)) open.delete(path);
    else {
      open.add(path);
      if (!folders.has(path)) void list(path);
    }
  }

  function openFile(path: string, keep: boolean, entry?: FsEntry): void {
    if (!root) return;
    // W3-06b: images, media, data and large texts open in their preview viewer.
    openTarget({ scope, base: root.path, path }, entry ? { kind: entry.kind, size: entry.size } : null, {
      keep,
    });
  }

  /** The files this chat changed (Edit, Write), relative to the shown folder. */
  let changed = $derived.by(() => {
    // A local set inside a derived value, not state.
    // eslint-disable-next-line svelte/prefer-svelte-reactivity
    const out = new Set<string>();
    const base = root?.path.toLowerCase().replaceAll('\\', '/');
    if (!chat || !base) return out;
    for (const tool of sessions.get(chat.session.id)?.timeline.edits ?? []) {
      const path = (tool.input as Record<string, unknown> | null)?.file_path;
      if (typeof path !== 'string') continue;
      const norm = path.replaceAll('\\', '/').toLowerCase();
      if (norm.startsWith(`${base}/`)) out.add(norm.slice(base.length + 1));
    }
    return out;
  });
  /** Only files carry the mark (ide-layout.md §9); folders stay plain. */
  const isChanged = (path: string) => changed.has(path.toLowerCase());

  /** The open file tab's path in this folder (its row is selected). */
  let current = $derived.by(() => {
    const target = layout.active.target;
    return target && root && target.base.toLowerCase() === root.path.toLowerCase() ? target.path : null;
  });
</script>

{#snippet tree(path: string, depth: number)}
  {@const folder = folders.get(path)}
  {#if !folder || folder.status === 'loading'}
    <p class="h-6 text-[12px] leading-6 text-faint" style:padding-left="{10 + depth * 14}px">
      {t('layout.files.loading')}
    </p>
  {:else if folder.status === 'failed'}
    <p class="h-6 text-[12px] leading-6 text-faint" style:padding-left="{10 + depth * 14}px">
      {t('layout.files.failed')}
    </p>
  {:else}
    {#if depth === 0 && folder.entries.length === 0}
      <p class="px-3 py-2 text-[12px] text-faint">{t('layout.files.empty')}</p>
    {/if}
    {#each folder.entries as entry (entry.name)}
      {@const child = path ? `${path}/${entry.name}` : entry.name}
      {@const mark = isChanged(child)}
      <li>
        <button
          type="button"
          class={cn(
            'relative flex h-6 w-full items-center gap-1.5 rounded-md pr-2 text-left text-[12.5px] text-body hover:bg-hover',
            current === child && 'bg-selected text-foreground',
            (entry.ignored || entry.hidden) && 'opacity-50',
          )}
          style:padding-left="{8 + depth * 14}px"
          aria-expanded={entry.isDir ? open.has(child) : undefined}
          title={child}
          onclick={() => (entry.isDir ? toggle(child) : openFile(child, false, entry))}
          ondblclick={() => {
            if (!entry.isDir) openFile(child, true, entry);
          }}
          data-file-row={child}
        >
          {#each Array.from({ length: depth }, (_, d) => d) as d (d)}
            <span class="absolute inset-y-0 w-px bg-border" style:left="{15 + d * 14}px" aria-hidden="true"
            ></span>
          {/each}
          {#if entry.isDir}
            {#if open.has(child)}
              <ChevronDown class="size-3.5 shrink-0 text-faint" />
            {:else}
              <ChevronRight class="size-3.5 shrink-0 text-faint" />
            {/if}
          {:else}
            <FileText class="size-3.5 shrink-0 text-faint" />
          {/if}
          <span class={cn('min-w-0 flex-1 truncate', mark && 'text-foreground')}>{entry.name}</span>
          {#if mark}
            <span title={t('layout.files.changedBy')}><Bot class="size-3 text-muted-foreground" /></span>
          {/if}
        </button>
        {#if entry.isDir && open.has(child)}
          <ul>{@render tree(child, depth + 1)}</ul>
        {/if}
      </li>
    {/each}
    {#if folder.truncated}
      <p class="h-6 text-[11.5px] leading-6 text-faint" style:padding-left="{10 + depth * 14}px">
        {t('layout.files.truncated')}
      </p>
    {/if}
  {/if}
{/snippet}

<div class="flex min-h-0 flex-1 flex-col" data-files-view>
  <div class="flex h-8 shrink-0 items-center gap-1 pr-1.5 pl-3 text-[12px]">
    {#if root && roots && roots.length > 1}
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          {#snippet child({ props })}
            <button
              type="button"
              {...props}
              class="flex min-w-0 items-center gap-1 text-muted-foreground hover:text-foreground"
              aria-label={t('layout.files.root')}
            >
              <span class="truncate">{root.path}</span>
              <ChevronDown class="size-3 shrink-0 text-faint" />
            </button>
          {/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="start" class="w-72">
          {#each roots as option (option.id)}
            <DropdownMenu.Item onSelect={() => (chosen = option.path)}>
              <FolderGit2 /><span class="truncate">{option.path}</span>
            </DropdownMenu.Item>
          {/each}
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    {:else if root}
      <span class="min-w-0 truncate text-muted-foreground" title={root.path}>{root.path}</span>
    {/if}
    <span class="ml-auto">
      <IconButton label={t('layout.files.refresh')} size="icon-xs" onclick={() => void loadRoots()}>
        <RefreshCw />
      </IconButton>
    </span>
  </div>

  {#if failed}
    <p class="px-3 py-2 text-[12.5px] text-muted-foreground">{t('layout.files.failed')}</p>
  {:else if roots && !root}
    <p class="px-3 py-2 text-[12.5px] text-muted-foreground">{t('layout.files.empty')}</p>
  {:else if root}
    <ul class="min-h-0 flex-1 overflow-auto px-2 pb-3" aria-label={root.path}>
      {@render tree('', 0)}
    </ul>
  {:else}
    <p class="px-3 py-2 text-[12px] text-faint">{t('layout.files.loading')}</p>
  {/if}
</div>
