<script lang="ts">
  // The folders of other Windows users the user let Monolith's git work in, in the Trust card of a
  // project's page (docs/design/redesign/git-profiles.md 2.5, git.md 6.12): one row each, with Remove,
  // after which Monolith's git refuses the folder again, so the page's other cards read what git
  // still reads. Nothing shows while there is none.
  import { untrack } from 'svelte';
  import { Button, SettingRow } from '$lib/components/ui';
  import { visibleText } from '$lib/cards/visibleText';
  import { git } from '$lib/git';
  import { projectRepos } from '$lib/git-profiles';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectItem } from '$lib/ipc/client';
  import { pathKey } from '$lib/layout/strip';
  import { worktreeSetup } from '$lib/stores';
  import RowState from '../RowState.svelte';

  let { project }: { project: ProjectItem } = $props();
  const t = i18n.t;

  let folders = $state.raw<readonly string[]>([]);
  let unread = $state<string | null>(null);
  let removing = $state<string | null>(null);
  let notRemoved = $state.raw<{ path: string; reason: string } | null>(null);
  /** The read that is shown: an answer for another project is no news. */
  let reads = 0;

  async function read(id: string): Promise<void> {
    const read = ++reads;
    const found = await git.trustedFolders(id);
    if (read !== reads) return;
    if ('folders' in found) {
      folders = found.folders;
      unread = null;
    } else unread = found.error.message;
  }

  $effect(() => {
    const id = project.id;
    untrack(() => {
      folders = [];
      unread = null;
      notRemoved = null;
      void read(id);
    });
  });

  /** Where it is: below the project's folder when it is in it, else the whole path. */
  function shown(path: string): string {
    const root = pathKey(project.path).replace(/[\\/]+$/u, '');
    const key = pathKey(path);
    const inside = key.startsWith(`${root}\\`) || key.startsWith(`${root}/`);
    return visibleText(inside ? path.slice(root.length + 1) : path);
  }

  async function remove(path: string): Promise<void> {
    if (removing !== null) return;
    removing = path;
    notRemoved = null;
    const id = project.id;
    const done = await git.untrust(id, path);
    removing = null;
    if (!done) notRemoved = { path, reason: git.project(id).error?.message ?? '' };
    else {
      // A repository in that folder, or the project's own checkout, is not read any more.
      void projectRepos.load(id);
      void worktreeSetup.load(id);
    }
    await read(id);
  }
</script>

{#if unread !== null}
  <RowState
    label={t('settings.projects.foreign.list')}
    row="foreign-folders"
    failed={visibleText(unread)}
    onretry={() => void read(project.id)}
  />
{/if}
{#each folders as path (path)}
  <SettingRow
    label={shown(path)}
    detail={notRemoved?.path === path
      ? t('settings.projects.notRemoved', { reason: visibleText(notRemoved.reason) })
      : t('settings.projects.foreign')}
    detailTone={notRemoved?.path === path ? 'error' : 'muted'}
    data-setting-row="foreign-folder"
    data-foreign-folder={path}
  >
    <Button
      variant="ghost"
      size="sm"
      busy={removing === path}
      aria-label={t('settings.projects.foreign.removeNamed', { path: visibleText(path) })}
      onclick={() => void remove(path)}
    >
      {t('settings.projects.foreign.remove')}
    </Button>
  </SettingRow>
{/each}
