<script lang="ts">
  // The menu of the Remote tile's label (docs/design/redesign/git.md 2.11): what is done to the remotes.
  import { ContextMenu } from '$lib/components/ui';
  import { visibleText } from '$lib/cards/visibleText';
  import { gitDialogs } from '$lib/git';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';

  let { repo }: { repo: RepoState } = $props();
  const t = i18n.t;

  let remotes = $derived(repo.detail?.remotes ?? []);
</script>

{#each remotes as remote (remote.name)}
  {@const name = visibleText(remote.name)}
  {#if remotes.length > 1}<ContextMenu.Label>{name}</ContextMenu.Label>{/if}
  <ContextMenu.Item onselect={() => repo.fetch(remote.name)}>
    {t('git.menu.fetch', { remote: name })}
  </ContextMenu.Item>
  <ContextMenu.Item onselect={() => void repo.act({ op: 'prune', remote: remote.name })}>
    {t('git.menu.prune', { remote: name })}
  </ContextMenu.Item>
  <ContextMenu.Item
    onselect={() =>
      gitDialogs.open({ kind: 'editAddress', repo, remote: remote.name, address: remote.address })}
  >
    {t('git.menu.editAddress')}
  </ContextMenu.Item>
  <ContextMenu.Item onselect={() => gitDialogs.open({ kind: 'renameRemote', repo, remote: remote.name })}>
    {t('git.menu.rename')}
  </ContextMenu.Item>
  <ContextMenu.Item
    danger
    onselect={() => gitDialogs.open({ kind: 'removeRemote', repo, remote: remote.name })}
  >
    {t('git.menu.remove')}
  </ContextMenu.Item>
  <ContextMenu.Divider />
{/each}
<ContextMenu.Item onselect={() => gitDialogs.open({ kind: 'addRemote', repo })}>
  {t('git.menu.addRemote')}
</ContextMenu.Item>
