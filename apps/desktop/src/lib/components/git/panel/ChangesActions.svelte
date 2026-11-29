<script lang="ts">
  // The Changes panel's own action, in its header after its name: the Git tab of the project, at
  // the checkout the panel shows (a chat's worktree too). Without one the tab says why, as the panel
  // does.
  import { IconButton } from '$lib/components/ui';
  import { SquareArrowOutUpRight } from '$lib/components/ui/icons';
  import { git } from '$lib/git';
  import { openRepo } from '$lib/git/open';
  import { i18n } from '$lib/i18n/index.svelte';
  import { layout } from '$lib/stores';
  import type { PanelContext } from '../../shell/registry';

  let { context }: { context: PanelContext } = $props();
  const t = i18n.t;

  let projectId = $derived(context.projectId);
  let repo = $derived(projectId ? git.shown(projectId, 'panel', context.checkout ?? context.chat) : null);

  function open() {
    if (!projectId) return;
    if (repo) openRepo(projectId, repo);
    else layout.openGit(projectId);
  }
</script>

{#if projectId}
  <IconButton
    size="sm"
    icon={SquareArrowOutUpRight}
    label={t('git.panel.openTab')}
    onclick={open}
    data-git-panel-open
  />
{/if}
