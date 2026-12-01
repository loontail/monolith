<script lang="ts">
  // The menu of a changed file. Items that do not apply are left out;
  // it acts on every selected file where that makes sense.
  import { ContextMenu } from '$lib/components/ui';
  import type { ChangeEntry } from '$lib/git/api';
  import { sourceOf, split } from '$lib/git/changes';
  import {
    fileTarget,
    fullPath,
    openCentre,
    openDiff,
    openFile,
    openHistory,
    showInExplorer,
  } from '$lib/git/open';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { copyText } from '$lib/workspace/external';

  interface Props {
    projectId: string;
    repo: RepoState;
    where: 'panel' | 'tab';
    /** The file the menu was opened on. */
    entry: ChangeEntry;
    /** The selected files it is one of. */
    entries: readonly ChangeEntry[];
  }

  let { projectId, repo, where, entry, entries }: Props = $props();
  const t = i18n.t;

  let paths = $derived(entries.map((e) => e.path));
  let target = $derived(fileTarget(projectId, repo.view, entry.path));
  let there = $derived(entry.letter !== 'D' && !entry.folder && entry.submodule === null);
  let name = $derived(split(entry.path).name);
  let extension = $derived.by(() => {
    const at = name.lastIndexOf('.');
    return at > 0 && !entry.folder ? name.slice(at + 1) : null;
  });
  let folder = $derived(entry.folder ? entry.path.replace(/\/$/u, '') : split(entry.path).folder);

  function discard() {
    void repo.act({
      op: 'discard',
      files: entries.map(({ path, from, group, untracked }) => ({ path, from, group, untracked })),
    });
  }

  function ignore(kind: 'file' | 'extension' | 'folder') {
    void repo.act({ op: 'ignore', what: { kind, path: kind === 'folder' ? folder : entry.path } });
  }
</script>

{#if entry.group === 'conflict'}
  {@const sides = repo.detail?.sides}
  <ContextMenu.Item onselect={() => openDiff(projectId, repo, entry, where)}>
    {t('git.menu.mergeTool')}
  </ContextMenu.Item>
  <ContextMenu.Divider />
  <ContextMenu.Item
    detail={sides?.current}
    onselect={() => void repo.act({ op: 'resolveAll', how: 'current', paths })}
  >
    {t('git.menu.takeCurrent')}
  </ContextMenu.Item>
  <ContextMenu.Item
    detail={sides?.incoming}
    onselect={() => void repo.act({ op: 'resolveAll', how: 'incoming', paths })}
  >
    {t('git.menu.takeIncoming')}
  </ContextMenu.Item>
  <!-- While a file's text has conflict markers, Mark resolved waits for the merge tool or Edit. -->
  {#if !entries.some((e) => repo.detail?.marked.includes(e.path))}
    <ContextMenu.Item keys="Space" onselect={() => void repo.act({ op: 'markResolved', paths })}>
      {t('git.menu.resolved')}
    </ContextMenu.Item>
  {/if}
  <ContextMenu.Divider />
  <ContextMenu.Item onselect={() => void repo.act({ op: 'resolveReset', path: entry.path })}>
    {t('git.menu.startOver')}
  </ContextMenu.Item>
{:else}
  {#if there && target}
    <ContextMenu.Item onselect={() => openFile(target)}>{t('git.menu.openFile')}</ContextMenu.Item>
  {/if}
  {#if !entry.folder}
    <ContextMenu.Item keys="Enter" onselect={() => openDiff(projectId, repo, entry, where)}>
      {t('git.menu.openDiff')}
    </ContextMenu.Item>
  {/if}
  {#if entry.group === 'unstaged'}
    <ContextMenu.Item keys="Space" onselect={() => repo.stage(paths)}>{t('git.menu.stage')}</ContextMenu.Item>
    {#if repo.detail?.op === null}
      <ContextMenu.Item onselect={() => repo.stash(null, paths)}>{t('git.menu.stash')}</ContextMenu.Item>
    {/if}
    {#if entry.untracked}
      <ContextMenu.Divider />
      <ContextMenu.Sub>
        <ContextMenu.SubTrigger>{t('git.menu.ignore')}</ContextMenu.SubTrigger>
        <ContextMenu.SubContent label={t('git.menu.ignore')}>
          {#if !entry.folder}
            <ContextMenu.Item onselect={() => ignore('file')}>{t('git.menu.ignoreFile')}</ContextMenu.Item>
          {/if}
          {#if extension}
            <ContextMenu.Item onselect={() => ignore('extension')}>
              {t('git.menu.ignoreExtension', { extension })}
            </ContextMenu.Item>
          {/if}
          {#if folder}
            <ContextMenu.Item onselect={() => ignore('folder')}>
              {t('git.menu.ignoreFolder')}
            </ContextMenu.Item>
          {/if}
        </ContextMenu.SubContent>
      </ContextMenu.Sub>
    {/if}
  {:else}
    <ContextMenu.Item keys="Space" onselect={() => repo.unstage(paths)}>
      {t('git.menu.unstage')}
    </ContextMenu.Item>
  {/if}
  {#if !entry.folder && entry.submodule === null && !entry.untracked}
    <ContextMenu.Divider />
    <ContextMenu.Item
      onselect={() =>
        there && target ? openHistory(target) : openCentre(projectId, repo, sourceOf(entry), 'history')}
    >
      {t('git.menu.history')}
    </ContextMenu.Item>
  {/if}
  <ContextMenu.Divider />
  <ContextMenu.Item onselect={() => void copyText(fullPath(repo.view, entry.path))}>
    {t('git.menu.copyPath')}
  </ContextMenu.Item>
  <ContextMenu.Item onselect={() => void copyText(entry.path)}>{t('git.menu.copyRelative')}</ContextMenu.Item>
  {#if target && entry.letter !== 'D'}
    <ContextMenu.Item onselect={() => void showInExplorer(target)}>{t('git.menu.explorer')}</ContextMenu.Item>
  {/if}
  <ContextMenu.Divider />
  <ContextMenu.Item danger keys="Del" onselect={discard}>{t('git.menu.discard')}</ContextMenu.Item>
{/if}
