<script lang="ts">
  // The menu of the Remote group's label, each row with its mark: Fetch and Prune of each remote, Add
  // a remote, then what changes a remote: its rows with one remote, a submenu per remote with several.
  // Remove, the dangerous one, stands last.
  import { ContextMenu } from '@monolith/design-system';
  import { Cloud, Eraser, Link2, Pencil, Plus, RotateCw, Trash2 } from '@monolith/design-system/icons';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { gitDialogs } from '$lib/git';
  import type { RemoteView } from '$lib/git/api';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';

  let { repo }: { repo: RepoState } = $props();
  const t = i18n.t;

  let remotes = $derived(repo.detail?.remotes ?? []);
</script>

{#snippet changes(remote: RemoteView)}
  <ContextMenu.Item
    icon={Link2}
    onselect={() =>
      gitDialogs.open({ kind: 'editAddress', repo, remote: remote.name, address: remote.address })}
  >
    {t('git.menu.editAddress')}
  </ContextMenu.Item>
  <ContextMenu.Item
    icon={Pencil}
    onselect={() => gitDialogs.open({ kind: 'renameRemote', repo, remote: remote.name })}
  >
    {t('git.menu.rename')}
  </ContextMenu.Item>
  <ContextMenu.Divider />
  <ContextMenu.Item
    icon={Trash2}
    danger
    onselect={() => gitDialogs.open({ kind: 'removeRemote', repo, remote: remote.name })}
  >
    {t('git.menu.remove')}
  </ContextMenu.Item>
{/snippet}

{#each remotes as remote (remote.name)}
  {@const name = visibleText(remote.name)}
  <ContextMenu.Item icon={RotateCw} onselect={() => repo.fetch(remote.name)}>
    {t('git.menu.fetch', { remote: name })}
  </ContextMenu.Item>
  <ContextMenu.Item icon={Eraser} onselect={() => void repo.act({ op: 'prune', remote: remote.name })}>
    {t('git.menu.prune', { remote: name })}
  </ContextMenu.Item>
{/each}
<ContextMenu.Item icon={Plus} onselect={() => gitDialogs.open({ kind: 'addRemote', repo })}>
  {t('git.menu.addRemote')}
</ContextMenu.Item>
{#if remotes.length === 1 && remotes[0]}
  <ContextMenu.Divider />
  {@render changes(remotes[0])}
{:else if remotes.length > 1}
  <ContextMenu.Divider />
  {#each remotes as remote (remote.name)}
    <ContextMenu.Sub>
      <ContextMenu.SubTrigger icon={Cloud}>{visibleText(remote.name)}</ContextMenu.SubTrigger>
      <ContextMenu.SubContent label={visibleText(remote.name)}>
        {@render changes(remote)}
      </ContextMenu.SubContent>
    </ContextMenu.Sub>
  {/each}
{/if}
