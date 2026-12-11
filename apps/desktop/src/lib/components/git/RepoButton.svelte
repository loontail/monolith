<script lang="ts">
  // The repository a Git view shows, apart from its branch: its sign (a book; a worktree's folder),
  // its name and, where `repoRows` lists more than one row, a chevron: then it is the picker of those
  // rows (`RepoMenu`, under it), a plate under the pointer and while its menu is open. In the Git tab
  // (`place="tools"`) it opens the graph's head, the toolbar's one control with a word, 32 high as its
  // tools, its pick the tab of that repository; beside a chat (`place="head"`) it stands at the end
  // of the Changes window's head, before ↗ and ⋯, the chats' pick: short of room its name gives way
  // before the branch's, and where the column is narrow it is its sign and chevron alone. Its tooltip names it. With one row it is the same words without the
  // chevron: nothing to press or to Tab to.
  import { CutText, Pressable, Tip } from '@monolith/design-system';
  import { BookBookmark, ChevronDown, FolderGit2 } from '@monolith/design-system/icons';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { git } from '$lib/git';
  import type { RepoView } from '$lib/git/api';
  import type { PanelChat } from '$lib/git/projects.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '@monolith/design-system/utils';
  import RepoMenu, { repoRows } from './RepoMenu.svelte';

  interface Props {
    projectId: string;
    where: 'tab' | 'panel';
    /** The panel's chat (`PanelContext.checkout`). */
    chat?: PanelChat | null;
    /** The checkout on screen, as it is listed. */
    view: RepoView | null;
    place: 'tools' | 'head';
    /** In the toolbar: px it takes with its whole name, which the toolbar folds its tools for. */
    whole?: number;
  }

  let { projectId, where, chat = null, view, place, whole = $bindable(0) }: Props = $props();
  const t = i18n.t;

  let picker = $derived(repoRows(projectId, where, chat).length > 1);
  let worktree = $derived(view?.kind === 'worktree');
  let name = $derived(view ? visibleText(git.nameOf(projectId, view)) : '');
  let says = $derived(`${worktree ? t('git.worktree') : t('git.repository')}: ${name}`);

  /**
   * Its box, a picker's or not: a grid whose name's column alone gives way, so the sign and the
   * chevron always show. In the toolbar a tool's height and the island's corner less its inset; in a
   * pane's head a chip on the head's baseline that gives way before what stands beside it (the
   * branch keeps its name first), its name gone where the column is narrow.
   */
  let box = $derived(
    cn(
      'grid gap-1.5',
      picker ? 'grid-cols-[auto_minmax(0,max-content)_auto]' : 'grid-cols-[auto_minmax(0,max-content)]',
      place === 'tools'
        ? 'h-control-md max-w-pick items-center rounded-nested px-2 text-fg'
        : 'h-7 shrink-[999] items-baseline rounded-sm px-2 py-1 text-muted',
    ),
  );
</script>

{#snippet words()}
  {@const Icon = worktree ? FolderGit2 : BookBookmark}
  <Icon size={16} class="shrink-0 self-center" />
  <CutText
    text={name}
    class={cn('text-fg', place === 'head' && '@max-[360px]/head:hidden')}
    data-git-repo-name
  />
{/snippet}

{#if view && name !== ''}
  <Tip text={says} names>
    {#snippet children({ props: tipProps })}
      {#if picker}
        <RepoMenu {projectId} {where} {chat} offset={6} alignOffset={0}>
          {#snippet trigger({ props })}
            <Pressable
              {...props}
              {...tipProps}
              class={cn(
                box,
                'transition-colors over:bg-hover over:text-fg down:veil-pressed aria-expanded:bg-hover aria-expanded:text-fg',
              )}
              aria-label={says}
              data-git-repository="picker"
              data-git-repo-place={place}
            >
              {@render words()}
              <ChevronDown size={12} class="shrink-0 self-center" />
            </Pressable>
          {/snippet}
        </RepoMenu>
      {:else}
        <span {...tipProps} class={box} data-git-repository="plain" data-git-repo-place={place}>
          {@render words()}
        </span>
      {/if}
    {/snippet}
  </Tip>
  {#if place === 'tools'}
    <!-- Its whole name, measured unseen beside it (its place stands `relative`). -->
    <span
      bind:offsetWidth={whole}
      class={cn(box, 'invisible absolute top-0 left-0 whitespace-nowrap')}
      aria-hidden="true"
      data-git-repo-whole
    >
      <BookBookmark size={16} class="self-center" /><span>{name}</span>{#if picker}<ChevronDown
          size={12}
          class="self-center"
        />{/if}
    </span>
  {/if}
{/if}
