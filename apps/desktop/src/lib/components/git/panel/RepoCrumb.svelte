<script lang="ts">
  // The Changes window's repository, after its name in its head. Inside Git it is the tab's one picker
  // of the repository it shows (Git's toolbar has none): the project's repositories, that repository's
  // worktrees and New worktree…. Beside a chat, where there is a choice (several repositories,
  // submodules among them, or the chat's worktree besides the project's), it is a picker of those;
  // else it is the name as plain words, a step of the head's path ("Changes / atlas", `Crumb`). A
  // picker is a chip after the window's name, no slash before it: the repository's sign, its name, its
  // branch (or what a detached HEAD is at) and a chevron, a plate under the pointer and while its menu,
  // under it, is open. Its tooltip names the branch. The name and the branch give way, down to a few
  // letters; the head's actions never do.
  import { Crumb, CutText, Pressable, Tip } from '$lib/components/ui';
  import { Branch, ChevronDown, FolderGit2, Git } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { git } from '$lib/git';
  import { openWorktree } from '$lib/git/open';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { PanelContext } from '../../shell/registry';
  import RepoMenu, { repoRows } from '../RepoMenu.svelte';
  import { ChangesCheckout } from './checkout.svelte';

  let { context }: { context: PanelContext } = $props();
  const t = i18n.t;

  const checkout = new ChangesCheckout(() => context);
  let projectId = $derived(checkout.projectId);
  let listed = $derived(checkout.listed);
  let repo = $derived(checkout.repo);
  let inGit = $derived(checkout.where === 'tab');
  let picker = $derived(
    projectId !== null && (inGit ? listed !== null : repoRows(projectId, 'panel', checkout.chat).length > 1),
  );
  let name = $derived(projectId && listed ? visibleText(git.nameOf(projectId, listed)) : '');
  let worktree = $derived(listed?.kind === 'worktree');
  let head = $derived(listed ? (git.repo(listed.id)?.head ?? listed.brief?.head ?? null) : null);
  /** The branch, or what a detached HEAD is at (its tag, else its first digits). */
  let branch = $derived(listed ? visibleText(head?.label ?? listed.head ?? '') : '');
  let tip = $derived.by(() => {
    if (branch === '') return name;
    return head?.kind === 'detached'
      ? t('git.panel.at', { name, head: branch })
      : t('git.panel.on', { name, branch });
  });

  function newWorktree() {
    if (projectId && repo) {
      const id = projectId;
      git.newWorktree({ projectId: id, repoId: repo.id, oncreated: (made) => openWorktree(id, made) });
    }
  }
</script>

{#if projectId && (listed || picker)}
  {#if picker}
    <RepoMenu
      {projectId}
      where={checkout.where}
      chat={checkout.chat}
      worktrees={inGit ? (repo?.refs?.worktrees ?? []) : undefined}
      onnewworktree={inGit && repo?.detail?.brief.head.oid ? newWorktree : undefined}
      offset={6}
      alignOffset={-8}
    >
      {#snippet trigger({ props })}
        <Tip text={tip}>
          {#snippet children({ props: tipProps })}
            <!-- Its words on the head's baseline, the window's name's: the icons centred beside them. -->
            <Pressable
              {...props}
              {...tipProps}
              class="ml-2 flex h-7 min-w-0 shrink-[999] items-baseline gap-1.5 rounded-sm px-2 py-1 text-muted transition-colors over:bg-hover over:text-fg aria-expanded:bg-hover aria-expanded:text-fg"
              aria-label="{t('git.repository')}: {name}"
              data-git-repository
              data-git-repo-crumb="picker"
            >
              {#if worktree}<FolderGit2 size={14} class="shrink-0 self-center" />{:else}<Git
                  size={14}
                  class="shrink-0 self-center"
                />{/if}
              <CutText text={name} class="text-fg" />
              {#if branch !== ''}
                <span class="flex min-w-0 shrink-[2] items-baseline gap-1 text-faint" data-git-repo-branch>
                  <Branch size={12} class="shrink-0 self-center" />
                  <CutText text={branch} />
                </span>
              {/if}
              <ChevronDown size={12} class="shrink-0 self-center" />
            </Pressable>
          {/snippet}
        </Tip>
      {/snippet}
    </RepoMenu>
  {:else}
    <Tip text={tip}>
      {#snippet children({ props: tipProps })}
        <Crumb {...tipProps} sep="/" text={name} class="min-w-7 shrink-[999]" data-git-repo-crumb="plain" />
      {/snippet}
    </Tip>
  {/if}
{/if}
