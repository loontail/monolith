<script lang="ts">
  // The Changes window's repository, after its name in its head ("Changes / atlas"). Beside a chat,
  // where there is a choice (several repositories, submodules among them, or the chat's worktree
  // besides the project's), it is a picker that opens the menu of them under it; else, and always
  // inside Git, whose toolbar has the picker, it is the name as plain text, standing where a picker's
  // would. Its tooltip names the branch, or what a detached HEAD is at. The name gives way first, down
  // to a few letters; the head's actions never do.
  import { Button, CutText, Tip } from '$lib/components/ui';
  import { FolderGit2 } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { git } from '$lib/git';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import type { PanelContext } from '../../shell/registry';
  import RepoMenu, { repoRows } from '../RepoMenu.svelte';
  import { ChangesCheckout } from './checkout.svelte';

  let { context }: { context: PanelContext } = $props();
  const t = i18n.t;

  const checkout = new ChangesCheckout(() => context);
  let projectId = $derived(checkout.projectId);
  let listed = $derived(checkout.listed);
  let picker = $derived(
    projectId !== null &&
      checkout.where === 'panel' &&
      repoRows(projectId, 'panel', checkout.chat).length > 1,
  );
  let name = $derived(projectId && listed ? visibleText(git.nameOf(projectId, listed)) : '');
  let worktree = $derived(listed?.kind === 'worktree');
  /** The branch, or what a detached HEAD is at (its tag, else its first digits). */
  let tip = $derived.by(() => {
    if (!listed) return '';
    const head = git.repo(listed.id)?.head ?? listed.brief?.head ?? null;
    const label = visibleText(head?.label ?? listed.head ?? '');
    if (label === '') return name;
    return head?.kind === 'detached'
      ? t('git.panel.at', { name, head: label })
      : t('git.panel.on', { name, branch: label });
  });
</script>

{#if projectId && (listed || picker)}
  <span class="-mx-0.5 shrink-0 text-faint" aria-hidden="true">/</span>
  {#if picker}
    <RepoMenu {projectId} where="panel" chat={checkout.chat} offset={6} alignOffset={0}>
      {#snippet trigger({ props })}
        <Tip text={tip}>
          {#snippet children({ props: tipProps })}
            <Button
              {...props}
              {...tipProps}
              variant="crumb"
              size="sm"
              icon={worktree ? FolderGit2 : undefined}
              chevron
              class={cn('shrink-[999]', worktree ? 'min-w-[81px]' : 'min-w-[60px]')}
              aria-label="{t('git.repository')}: {name}"
              data-git-repository
              data-git-repo-crumb="picker"
            >
              <CutText text={name} />
            </Button>
          {/snippet}
        </Tip>
      {/snippet}
    </RepoMenu>
  {:else}
    <!-- The crumb button's padding, border included, so the name stands where a picker's would. -->
    <Tip text={tip}>
      {#snippet children({ props: tipProps })}
        <span {...tipProps} class="flex min-w-[46px] shrink-[999] px-[9px]" data-git-repo-crumb="plain">
          <CutText text={name} class="text-label font-medium text-muted" />
        </span>
      {/snippet}
    </Tip>
  {/if}
{/if}
