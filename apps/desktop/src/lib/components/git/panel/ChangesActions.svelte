<script lang="ts">
  // The Changes window's own actions, at its head's end. Beside a chat, Open in Git (↗): the project's
  // Git tab at the checkout the window shows (a chat's worktree too), as it was left; without a
  // checkout the tab says why, as the window does. In every place More actions (⋯): the menu of the
  // uncommitted changes, there and off while there are none, so ↗ never moves. ↗ stands before ⋯,
  // both of the commit pane's size, so ⋯ stands where the commit pane's ⋯ does, plate and all.
  import { IconButton, Menu } from '@monolith/design-system';
  import { Ellipsis, SquareArrowOutUpRight } from '@monolith/design-system/icons';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { git } from '$lib/git';
  import { openRepo } from '$lib/git/open';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app, layout } from '$lib/stores';
  import type { PanelContext } from '../../shell/registry';
  import WorkMenu from '../WorkMenu.svelte';
  import { ChangesCheckout } from './checkout.svelte';

  let { context }: { context: PanelContext } = $props();
  const t = i18n.t;

  const checkout = new ChangesCheckout(() => context);
  let projectId = $derived(checkout.projectId);
  let repo = $derived(checkout.repo);
  /** The checkout's name, else the project's: the Git tab is named after it. */
  let name = $derived.by(() => {
    const listed = checkout.listed;
    if (!projectId) return '';
    return visibleText(listed ? git.nameOf(projectId, listed) : (app.project(projectId)?.name ?? ''));
  });
  /** The menu has something only while there are changes. */
  let changed = $derived(repo !== null && repo.groups.changes.length + repo.groups.staged.length > 0);
  let more = $state(false);
  // The last change went (a discard, a commit elsewhere): nothing is left to act on.
  $effect(() => {
    if (!changed) more = false;
  });

  function open() {
    if (!projectId) return;
    const shown = checkout.asked;
    if (shown) openRepo(projectId, shown);
    else layout.openGit(projectId);
  }
</script>

{#if projectId}
  {#if checkout.where === 'panel'}
    <IconButton
      icon={SquareArrowOutUpRight}
      label={t('git.panel.openIn', { name })}
      size="lg"
      corner="nested"
      onclick={open}
      data-git-panel-open
    />
  {/if}
  <Menu.Root kind="action" bind:open={more}>
    <Menu.Trigger>
      {#snippet child({ props })}
        <IconButton
          {...props}
          icon={Ellipsis}
          label={t('git.column.more')}
          size="lg"
          corner="nested"
          why={changed ? undefined : t('git.panel.noChanges')}
          data-git-panel-more
        />
      {/snippet}
    </Menu.Trigger>
    <Menu.Content align="end" label={t('git.column.more')}>
      {#if repo}<WorkMenu {repo} />{/if}
    </Menu.Content>
  </Menu.Root>
{/if}
