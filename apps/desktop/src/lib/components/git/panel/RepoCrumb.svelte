<script lang="ts">
  // The Changes window's repository, after its name in its head: the same chip inside Git and beside
  // a chat, no slash before it: the repository's sign (a worktree's folder for one), its name and its
  // branch (or what a detached HEAD is at). Where `repoRows` lists more than one row (several
  // repositories, submodules among them, or a worktree that shows besides the project's) it is the
  // picker of them (`RepoMenu`): a chevron after the branch, a plate under the pointer and while its
  // menu, under it, is open; inside Git its pick is the tab's (Git's toolbar has none), beside a chat
  // the chats'. With one row it is the same words without the chevron: nothing to press or to Tab to.
  // Its tooltip names the branch. The name and the branch give way, down to a few letters; the head's
  // actions never do.
  import { CutText, Pressable, Tip } from '$lib/components/ui';
  import { Branch, ChevronDown, FolderGit2, Git } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { git } from '$lib/git';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { PanelContext } from '../../shell/registry';
  import RepoMenu, { repoRows } from '../RepoMenu.svelte';
  import { ChangesCheckout } from './checkout.svelte';

  let { context }: { context: PanelContext } = $props();
  const t = i18n.t;

  /** The chip's box, a picker's or not: its words stand where they do either way. */
  const CHIP = 'ml-2 flex h-7 min-w-0 shrink-[999] items-baseline gap-1.5 rounded-sm px-2 py-1 text-muted';

  const checkout = new ChangesCheckout(() => context);
  let projectId = $derived(checkout.projectId);
  let listed = $derived(checkout.listed);
  let picker = $derived(projectId !== null && repoRows(projectId, checkout.where, checkout.chat).length > 1);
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
</script>

<!-- Its words on the head's baseline, the window's name's: the icons centred beside them. -->
{#snippet words()}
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
{/snippet}

{#if projectId && (listed || picker)}
  {#if picker}
    <RepoMenu {projectId} where={checkout.where} chat={checkout.chat} offset={6} alignOffset={-8}>
      {#snippet trigger({ props })}
        <Tip text={tip}>
          {#snippet children({ props: tipProps })}
            <Pressable
              {...props}
              {...tipProps}
              class="{CHIP} transition-colors over:bg-hover over:text-fg aria-expanded:bg-hover aria-expanded:text-fg"
              aria-label="{t('git.repository')}: {name}"
              data-git-repository
              data-git-repo-crumb="picker"
            >
              {@render words()}
              <ChevronDown size={12} class="shrink-0 self-center" />
            </Pressable>
          {/snippet}
        </Tip>
      {/snippet}
    </RepoMenu>
  {:else}
    <Tip text={tip}>
      {#snippet children({ props: tipProps })}
        <span {...tipProps} class={CHIP} data-git-repository data-git-repo-crumb="plain">
          {@render words()}
        </span>
      {/snippet}
    </Tip>
  {/if}
{/if}
