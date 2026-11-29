<script lang="ts">
  // The files of a commit or a stash: a click shows the diff in place of the graph, a click on the
  // file that shows brings the graph back; Edit opens the file in its tab, if the work tree has it.
  import { CardList, ContextMenu, EmptyState } from '$lib/components/ui';
  import { Pencil } from '$lib/components/ui/icons';
  import type { ChangeEntry, DiffSource } from '$lib/git/api';
  import { entryKey, sameSource } from '$lib/git/changes';
  import { fileTarget, fullPath, notInWorkTree, openFile, openHistory } from '$lib/git/open';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { targetId } from '$lib/layout/strip';
  import { openFile as openTab } from '$lib/workspace/open';
  import { copyText } from '$lib/workspace/external';
  import FileList from './FileList.svelte';

  interface Props {
    projectId: string;
    repo: RepoState;
    files: readonly ChangeEntry[];
    truncated: boolean;
    source: (entry: ChangeEntry) => DiffSource;
    /** The commit a version can be restored from. */
    commit: string;
  }

  let { projectId, repo, files, truncated, source, commit }: Props = $props();
  const t = i18n.t;

  let list = $state<HTMLElement>();
  const selected = (e: ChangeEntry) => repo.centre !== null && sameSource(source(e), repo.centre.source);
  const open = (e: ChangeEntry) => repo.open(source(e));
  /**
   * A click on the file that shows again: the graph comes back. The second click of a double click
   * leaves it be: the double click opens the file.
   */
  const toggle = (e: ChangeEntry, event: MouseEvent) => {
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
    if (target) openFile(target);
  }

  /** The file in a tab of its own, in Edit. */
  const editor = (e: ChangeEntry) => {
    const target = fileOf(e);
    return target
      ? {
          label: t('git.files.edit'),
          icon: Pencil,
          onclick: () => void openTab(target, null, { mode: 'edit', keep: true, focus: 'editor' }),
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

  let menu = $state.raw<ChangeEntry | null>(null);
  function oncontextmenucapture(event: MouseEvent) {
    const row = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-file-row]') : null;
    menu = files.find((e) => entryKey(e) === row?.dataset.fileRow) ?? null;
    if (menu) return;
    event.preventDefault();
    event.stopPropagation();
  }
</script>

{#if files.length === 0}
  <CardList label={t('git.details.files')}>
    <EmptyState scale="row" text={t('git.details.noFiles')} />
  </CardList>
{:else}
  <ContextMenu.Root>
    <ContextMenu.Trigger>
      {#snippet child({ props })}
        <div {...props} bind:this={list} {oncontextmenucapture} {onkeydown} {onfocusin}>
          <FileList
            label={t('git.details.files')}
            entries={files}
            {selected}
            onopen={toggle}
            edit={editor}
            ondblclick={edit}
            more={truncated ? t('git.files.more') : undefined}
            first
            capped
          />
        </div>
      {/snippet}
    </ContextMenu.Trigger>
    <ContextMenu.Content label={menu?.path}>
      {#if menu}
        {@const entry = menu}
        {@const target = fileOf(entry)}
        {#if target}
          <ContextMenu.Item onselect={() => openFile(target)}>{t('git.menu.openFile')}</ContextMenu.Item>
        {/if}
        <ContextMenu.Item keys="Enter" onselect={() => open(entry)}>
          {t('git.menu.openDiff')}
        </ContextMenu.Item>
        {#if entry.submodule === null}
          <ContextMenu.Item
            onselect={() => (target ? openHistory(target) : repo.open(source(entry), 'history'))}
          >
            {t('git.menu.history')}
          </ContextMenu.Item>
        {/if}
        <ContextMenu.Item onselect={() => void repo.act({ op: 'restoreFrom', commit, path: entry.path })}>
          {t('git.menu.restore')}
        </ContextMenu.Item>
        <ContextMenu.Divider />
        <ContextMenu.Item onselect={() => void copyText(fullPath(repo.view, entry.path))}>
          {t('git.menu.copyPath')}
        </ContextMenu.Item>
        <ContextMenu.Item onselect={() => void copyText(entry.path)}>
          {t('git.menu.copyRelative')}
        </ContextMenu.Item>
      {/if}
    </ContextMenu.Content>
  </ContextMenu.Root>
{/if}
