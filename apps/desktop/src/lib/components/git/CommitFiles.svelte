<script lang="ts">
  // The files of a commit or a stash, as a list with their folders or as a tree of them (the head's
  // toggle, kept for every commit): a click shows the diff in place of the graph, a click on the
  // file that shows brings the graph back; Edit opens the file in its tab, if the work tree has it.
  // Its menu filters the graph by the file or its folder (Find). The card reaches down to the foot of
  // the panel and scrolls on its own; where what stands over it leaves less room than seven rows,
  // the panel scrolls instead.
  import type { Snippet } from 'svelte';
  import { CardList, ContextMenu, EmptyState, Segmented } from '$lib/components/ui';
  import {
    ArchiveRestore,
    ArrowUpRight,
    Copy,
    File,
    FileDiff,
    Folder,
    History,
    List,
    ListTree,
    Pencil,
  } from '$lib/components/ui/icons';
  import { setFilesTree } from '$lib/git';
  import type { ChangeEntry, DiffSource } from '$lib/git/api';
  import { entryKey, sameSource, split } from '$lib/git/changes';
  import { fileTarget, fullPath, notInWorkTree, openAtChange, openFile, openHistory } from '$lib/git/open';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { gitUi } from '$lib/git/ui.svelte';
  import { visibleText } from '$lib/cards/visibleText';
  import { i18n } from '$lib/i18n/index.svelte';
  import { targetId } from '$lib/layout/strip';
  import { openFile as openTab } from '$lib/workspace/open';
  import { copyText } from '$lib/workspace/external';
  import ChangeTree from './ChangeTree.svelte';
  import FileList from './FileList.svelte';

  interface Props {
    projectId: string;
    repo: RepoState;
    files: readonly ChangeEntry[];
    truncated: boolean;
    source: (entry: ChangeEntry) => DiffSource;
    /** The commit a version can be restored from; null: several, none of whose versions is the one. */
    commit: string | null;
    /** Under the label: what the files are against, where it is not plain (a merge's first parent). */
    note?: Snippet;
  }

  let { projectId, repo, files, truncated, source, commit, note }: Props = $props();
  const t = i18n.t;

  let added = $derived(files.reduce((n, e) => n + (e.added ?? 0), 0));
  let removed = $derived(files.reduce((n, e) => n + (e.removed ?? 0), 0));

  let list = $state<HTMLElement>();
  const selected = (e: ChangeEntry) => repo.centre !== null && sameSource(source(e), repo.centre.source);
  const open = (e: ChangeEntry) => repo.open(source(e));
  /**
   * A click on the file that shows again: the graph comes back. The second click of a double click
   * leaves it be: the double click opens the file.
   */
  const toggle = (e: ChangeEntry, event: UIEvent) => {
    if (event.detail > 1) return;
    if (selected(e)) repo.centre = null;
    else open(e);
  };

  /** The file in the work tree, where its tab shows it: not deleted then, nor since. */
  const inTree = (e: ChangeEntry) =>
    e.letter === 'D' || e.submodule !== null ? null : fileTarget(projectId, repo.view, e.path);

  /** The tab ids of the listed files found not in the work tree. */
  let gone = $state.raw<ReadonlySet<string>>(new Set());
  $effect(() => {
    const targets = files.flatMap((e) => inTree(e) ?? []);
    let live = true;
    void notInWorkTree(targets).then((found) => {
      if (live) gone = found;
    });
    return () => {
      live = false;
    };
  });

  const fileOf = (e: ChangeEntry) => {
    const target = inTree(e);
    return target && !gone.has(targetId('file', target)) ? target : null;
  };

  function edit(e: ChangeEntry) {
    const target = fileOf(e);
    if (target) void openAtChange(target, repo.id, source(e));
  }

  /** The file in a tab of its own, in Edit. */
  const editor = (e: ChangeEntry) => {
    const target = fileOf(e);
    return target
      ? {
          label: t('git.files.edit'),
          icon: Pencil,
          onclick: () => void openTab(target, null, { mode: 'edit', focus: 'editor' }),
        }
      : undefined;
  };

  const rows = () => [...(list?.querySelectorAll<HTMLElement>('[data-file-row]') ?? [])];
  function onkeydown(event: KeyboardEvent) {
    const row = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-file-row]') : null;
    if (!row) return;
    const all = rows();
    const at = all.indexOf(row);
    const to =
      event.key === 'ArrowDown'
        ? at + 1
        : event.key === 'ArrowUp'
          ? at - 1
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? all.length - 1
              : null;
    if (to === null) return;
    event.preventDefault();
    all[Math.max(0, Math.min(all.length - 1, to))]?.querySelector<HTMLElement>('button')?.focus();
  }
  function onfocusin(event: FocusEvent) {
    const on = event.target instanceof Element ? event.target.closest('[data-file-row]') : null;
    if (!on) return;
    for (const row of rows())
      for (const b of row.querySelectorAll('button')) b.tabIndex = row === on ? 0 : -1;
  }

  /** Find keeps the commits that changed the file, or anything in its folder; the graph shows. */
  function filterBy(path: string) {
    repo.centre = null;
    repo.find.byPath(path);
  }

  let menu = $state.raw<ChangeEntry | null>(null);
  function oncontextmenucapture(event: MouseEvent) {
    const at = event.target instanceof Element ? event.target : null;
    // From the keys the tree has the menu of the row they are at.
    const active = at?.closest('[role="tree"]')?.getAttribute('aria-activedescendant');
    const row =
      at?.closest<HTMLElement>('[data-file-row]') ?? (active ? document.getElementById(active) : null);
    menu = files.find((e) => entryKey(e) === row?.dataset.fileRow) ?? null;
    if (menu) return;
    event.preventDefault();
    event.stopPropagation();
  }
</script>

<!-- How many, and the lines they add and take away. -->
{#snippet figures()}
  <span class="tabular-nums" data-git-files-count>
    {truncated ? t('git.files.countMore', { n: files.length }) : files.length}
  </span>
  {#if added || removed}
    <span aria-hidden="true">·</span>
    {#if added}<span class="text-change-add tabular-nums">+{added}</span>{/if}
    {#if removed}<span class="text-change-del tabular-nums">−{removed}</span>{/if}
  {/if}
{/snippet}

{#snippet shape()}
  <Segmented
    icons
    label={t('git.files.shape')}
    value={gitUi.filesTree ? 'tree' : 'list'}
    items={[
      { value: 'list', label: t('git.files.list'), icon: List },
      { value: 'tree', label: t('git.files.tree'), icon: ListTree },
    ]}
    onchange={(value) => setFilesTree(value === 'tree')}
    data-git-files-shape
  />
{/snippet}

{#if files.length === 0}
  <CardList label={t('git.details.files')} {note}>
    <EmptyState scale="row" text={t('git.details.noFiles')} />
  </CardList>
{:else}
  <ContextMenu.Root>
    <ContextMenu.Trigger>
      {#snippet child({ props })}
        <!-- No box of its own: the card is the panel's, to fill it. -->
        <div {...props} bind:this={list} class="contents" {oncontextmenucapture} {onkeydown} {onfocusin}>
          {#if gitUi.filesTree}
            <ChangeTree
              label={t('git.details.files')}
              entries={files}
              {selected}
              onopen={toggle}
              ondblclick={edit}
              beside={figures}
              {note}
              head={shape}
              more={truncated ? t('git.files.more') : undefined}
            />
          {:else}
            <FileList
              label={t('git.details.files')}
              entries={files}
              {selected}
              onopen={toggle}
              edit={editor}
              ondblclick={edit}
              beside={figures}
              {note}
              head={shape}
              more={truncated ? t('git.files.more') : undefined}
              first
              fill={7}
            />
          {/if}
        </div>
      {/snippet}
    </ContextMenu.Trigger>
    <ContextMenu.Content label={menu?.path}>
      {#if menu}
        {@const entry = menu}
        {@const target = fileOf(entry)}
        {#if target}
          <ContextMenu.Item icon={ArrowUpRight} onselect={() => openFile(target)}>
            {t('git.menu.openFile')}
          </ContextMenu.Item>
        {/if}
        <ContextMenu.Item icon={FileDiff} keys="Enter" onselect={() => open(entry)}>
          {t('git.menu.openDiff')}
        </ContextMenu.Item>
        {#if entry.submodule === null}
          <ContextMenu.Item
            icon={History}
            onselect={() => (target ? openHistory(target) : repo.open(source(entry), 'history'))}
          >
            {t('git.menu.history')}
          </ContextMenu.Item>
        {/if}
        {#if commit !== null}
          {@const at = commit}
          <ContextMenu.Item
            icon={ArchiveRestore}
            onselect={() => void repo.act({ op: 'restoreFrom', commit: at, path: entry.path })}
          >
            {t('git.menu.restore')}
          </ContextMenu.Item>
        {/if}
        <ContextMenu.Divider />
        {@const folder = split(entry.path).folder}
        <ContextMenu.Item icon={File} onselect={() => filterBy(entry.path)}>
          {t('git.find.byFile')}
        </ContextMenu.Item>
        {#if folder}
          <ContextMenu.Item icon={Folder} onselect={() => filterBy(`${folder}/`)}>
            {t('git.find.byFolder', { folder: visibleText(folder) })}
          </ContextMenu.Item>
        {/if}
        <ContextMenu.Divider />
        <ContextMenu.Item icon={Copy} onselect={() => void copyText(fullPath(repo.view, entry.path))}>
          {t('git.menu.copyPath')}
        </ContextMenu.Item>
        <ContextMenu.Item icon={Copy} onselect={() => void copyText(entry.path)}>
          {t('git.menu.copyRelative')}
        </ContextMenu.Item>
      {/if}
    </ContextMenu.Content>
  </ContextMenu.Root>
{/if}
