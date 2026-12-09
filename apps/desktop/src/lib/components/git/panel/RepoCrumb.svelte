<script lang="ts">
  // The Changes window's repository, after its name in its head ("Changes / atlas"), a step of the
  // head's path (`Crumb`). Inside Git it is the tab's one picker of the repository it shows (Git's
  // toolbar has none): the project's repositories, that repository's worktrees and New worktree….
  // Beside a chat, where there is a choice (several repositories, submodules among them, or the chat's
  // worktree besides the project's), it is a picker of those; else it is the name as plain words,
  // standing where a picker's would. A picker is a quiet link with a chevron that opens the menu of
  // them under it. Its tooltip names the branch, or what a detached HEAD is at. The name gives way
  // first, down to a few letters; the head's actions never do. A debug build's variant lab draws the
  // picker other ways (`repopicker`): b, a chip with a plate after the window's name, its branch in
  // it; c, two steps, the repository and its branch, which inside Git opens the branch menu.
  import { Crumb, CutText, Pressable, Tip } from '$lib/components/ui';
  import { Branch, ChevronDown, FolderGit2, Git } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { labVariant } from '$lib/dev/lab.svelte';
  import { git } from '$lib/git';
  import { openWorktree } from '$lib/git/open';
  import { gitUi } from '$lib/git/ui.svelte';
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
  /** How the picker is drawn: the variant lab's choice in a debug build, else 'a'. */
  let shape = $derived(labVariant('repopicker'));

  function newWorktree() {
    if (projectId && repo) {
      const id = projectId;
      git.newWorktree({ projectId: id, repoId: repo.id, oncreated: (made) => openWorktree(id, made) });
    }
  }

  /** Inside Git, c: the branch step opens the branch menu, as Alt+B does (`GitTab` anchors it). */
  function branches() {
    if (repo) gitUi.branches = gitUi.branches === repo.id ? null : repo.id;
  }
</script>

{#if projectId && (listed || picker)}
  <!-- Down to a few letters of the name: 28 px of them, beside the picker's chevron and the worktree's
       sign with their gaps of 4. -->
  {#if picker}
    <!-- Its trigger anew with each look the lab picks: the menu hangs from the one on screen. -->
    {#key shape}<RepoMenu
        {projectId}
        where={checkout.where}
        chat={checkout.chat}
        worktrees={inGit ? (repo?.refs?.worktrees ?? []) : undefined}
        onnewworktree={inGit && repo?.detail?.brief.head.oid ? newWorktree : undefined}
        offset={6}
        alignOffset={shape === 'b' ? -8 : 0}
      >
        {#snippet trigger({ props })}
          <Tip text={tip}>
            {#snippet children({ props: tipProps })}
              {#if shape === 'b'}
                <!-- A chip after the window's name: its plate under the pointer and while its menu is
                   open, the repository and its branch in it. -->
                <Pressable
                  {...props}
                  {...tipProps}
                  class="ml-2 flex h-7 min-w-0 shrink-[999] items-center gap-1.5 rounded-sm px-2 text-muted transition-colors over:bg-hover over:text-fg aria-expanded:bg-hover aria-expanded:text-fg"
                  aria-label="{t('git.repository')}: {name}"
                  data-git-repository
                  data-git-repo-crumb="picker"
                >
                  {#if worktree}<FolderGit2 size={14} class="shrink-0" />{:else}<Git
                      size={14}
                      class="shrink-0"
                    />{/if}
                  <CutText text={name} class="text-fg" />
                  {#if branch !== ''}
                    <span
                      class="flex min-w-0 shrink-[2] items-center gap-1 text-faint"
                      data-git-repo-branch-words
                    >
                      <Branch size={12} class="shrink-0" />
                      <CutText text={branch} />
                    </span>
                  {/if}
                  <ChevronDown size={12} class="shrink-0" />
                </Pressable>
              {:else}
                <Crumb
                  {...props}
                  {...tipProps}
                  sep="/"
                  text={name}
                  icon={worktree ? FolderGit2 : undefined}
                  chevron
                  class={cn('shrink-[999]', worktree ? 'min-w-[62px]' : 'min-w-11')}
                  aria-label="{t('git.repository')}: {name}"
                  data-git-repository
                  data-git-repo-crumb="picker"
                />
              {/if}
            {/snippet}
          </Tip>
        {/snippet}
      </RepoMenu>{/key}
    {#if shape === 'c' && branch !== ''}
      <!-- c: the branch, a step of its own; inside Git a link to the branch menu. -->
      {#if inGit && repo && head?.kind !== 'detached'}
        <Crumb
          sep="/"
          text={branch}
          icon={Branch}
          chevron
          onclick={branches}
          class="min-w-11 shrink-[999]"
          aria-haspopup="dialog"
          aria-expanded={gitUi.branches === repo.id}
          aria-label="{t('git.branch')}: {branch}"
          data-git-repo-branch
        />
      {:else}
        <Crumb sep="/" text={branch} icon={Branch} class="min-w-7 shrink-[999]" data-git-repo-branch />
      {/if}
    {/if}
  {:else}
    <Tip text={tip}>
      {#snippet children({ props: tipProps })}
        <Crumb {...tipProps} sep="/" text={name} class="min-w-7 shrink-[999]" data-git-repo-crumb="plain" />
      {/snippet}
    </Tip>
  {/if}
{/if}
