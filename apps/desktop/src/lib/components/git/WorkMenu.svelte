<script lang="ts">
  // The menu of the uncommitted changes, each row with its mark.
  import { ContextMenu } from '@monolith/design-system';
  import { Minus, Plus, Stash, Trash2 } from '@monolith/design-system/icons';
  import { gitDialogs } from '$lib/git';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';

  let { repo }: { repo: RepoState } = $props();
  const t = i18n.t;

  let { changes, staged } = $derived(repo.groups);
  let any = $derived(changes.length + staged.length > 0);
  let free = $derived(repo.detail?.op === null);
</script>

{#if changes.length > 0}
  <ContextMenu.Item icon={Plus} onselect={() => repo.stageAll()}>{t('git.menu.stageAll')}</ContextMenu.Item>
{/if}
{#if staged.length > 0}
  <ContextMenu.Item icon={Minus} onselect={() => repo.unstageAll()}>
    {t('git.menu.unstageAll')}
  </ContextMenu.Item>
{/if}
{#if any && free}
  <ContextMenu.Item icon={Stash} onselect={() => gitDialogs.open({ kind: 'stash', repo })}>
    {t('git.menu.stashMessage')}
  </ContextMenu.Item>
{/if}
{#if any}
  <ContextMenu.Divider />
  <ContextMenu.Item icon={Trash2} danger onselect={() => void repo.act({ op: 'discardAll' })}>
    {t('git.menu.discardAll')}
  </ContextMenu.Item>
{/if}
