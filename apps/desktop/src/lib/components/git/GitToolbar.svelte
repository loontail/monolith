<script lang="ts">
  // The graph pane's head: the repository or worktree it shows, where there is a choice; where the
  // window leaves no room for the refs, the branch that is checked out (its switcher); then the
  // history tools, icons in three groups ([Undo Redo] [Branch Stash Pop] [Find]: Find pressed while
  // its strip shows, with how many kinds of condition filter at its icon); and at its end the spinner
  // while the graph is read again. The sync tools are the commit pane's (`SyncTools`). Where both the
  // repository and the branch stand there, the branch keeps the words (five letters at least): the
  // repository is a folder's icon alone, its name in its tooltip, and the branch's counts are Push's
  // and Pull's, over the commit pane. Over the graph it is a plate at the graph's top right, and Find
  // opens in it: the plate widens to the left and its strip stands under the tools, which keep their
  // place, Find's button at the plate's end; its height is what the graph keeps free over its rows.
  import type { Attachment } from 'svelte/attachments';
  import { Bar, CutText, Pressable, Spinner, Tip } from '$lib/components/ui';
  import { Branch, ChevronDown, Folder, FolderGit2, Git, Search } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { git } from '$lib/git';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { toolsOf, type Tool } from '$lib/git/tools';
  import { kindsOf } from '$lib/git/find';
  import FindStrip from './find/FindStrip.svelte';
  import { summaryOf } from './find/words';
  import { gitUi } from '$lib/git/ui.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import RepoMenu from './RepoMenu.svelte';
  import SyncCount from './SyncCount.svelte';
  import ToolButton from './ToolButton.svelte';
  import { cancelOf, HOLDS, ICONS, KEYS, LABELS, pressTool, roving, runningOf } from './toolbar';

  /** Without `repo` (the repository cannot be read) another one can be chosen. */
  let {
    projectId,
    repo,
    float = false,
    height = $bindable(0),
  }: {
    projectId: string;
    repo: RepoState | null;
    /** A plate over the graph, at its top right, Find in it; in the pane's flow over a file. */
    float?: boolean;
    /** Px, the plate's height as drawn, Find's strip in it or not. */
    height?: number;
  } = $props();
  const t = i18n.t;

  /** The checkout on screen, as it is listed: while another is read, the one that still shows. */
  let view = $derived(repo?.view ?? git.view(projectId, 'tab'));
  let several = $derived(git.repositories(projectId).length > 1);
  let worktree = $derived(view?.kind === 'worktree');
  let name = $derived(view ? git.nameOf(projectId, view) : '');

  let tools = $derived(
    repo ? toolsOf({ name, detail: repo.detail, refs: repo.refs, pull: gitUi.pull }) : null,
  );
  const GROUPS: readonly (readonly Tool[])[] = [
    ['undo', 'redo'],
    ['branch', 'stash', 'pop'],
  ];

  /** Kinds of condition Find filters by, the branches' focus among them. */
  let filtered = $derived(repo ? kindsOf(repo.find.conditions) + (repo.focus ? 1 : 0) : 0);

  function press(tool: Tool, anchor: HTMLElement) {
    if (repo) pressTool(repo, tool, anchor);
  }

  function toggleFind() {
    if (!repo) return;
    repo.centre = null;
    repo.find.toggle();
  }

  /** The branches' list opens at the switcher (`GitTab` anchors it). */
  function branches() {
    if (repo) gitUi.branches = gitUi.branches === repo.id ? null : repo.id;
  }
  let brief = $derived(repo?.detail?.brief ?? null);

  /** Find's strip in the plate. */
  let finding = $derived(float && repo !== null && repo.find.shown);

  const measure: Attachment<HTMLElement> = (el) => {
    const sizes = new ResizeObserver(() => (height = el.offsetHeight));
    sizes.observe(el);
    return () => sizes.disconnect();
  };
</script>

<Bar
  inset="browser"
  gap={12}
  {float}
  class={finding ? 'h-auto w-[min(640px,calc(100%-16px))] flex-wrap justify-end' : undefined}
  data-measure="git-toolbar"
  data-git-toolbar
  {@attach measure}
>
  <!-- Where the head stands: the repository and, narrow, the branch, side by side as one group (wide,
       the repository alone, straight in the head's row). -->
  <span
    class="contents @max-[860px]/content:flex @max-[860px]/content:min-w-0 @max-[860px]/content:shrink @max-[860px]/content:items-center @max-[860px]/content:gap-0.5"
    data-git-where
  >
    {#if several || worktree}
      {@const kind = worktree ? t('git.worktree') : t('git.repository')}
      <RepoMenu {projectId} where="tab" offset={7} alignOffset={0}>
        {#snippet trigger({ props })}
          <Tip text="{kind}: {visibleText(name)}">
            {#snippet children({ props: tip })}
              <Pressable
                {...props}
                {...tip}
                class="flex h-[30px] min-w-0 shrink items-center gap-1.5 rounded-sm px-2 text-muted over:bg-hover over:text-fg aria-expanded:bg-hover aria-expanded:text-fg @max-[860px]/content:px-[7px]"
                aria-label="{kind}: {name}"
                data-git-repository
              >
                {#if worktree}<FolderGit2 size={16} class="shrink-0" />{:else if repo}
                  <!-- Beside the branch's switcher a folder: Git's sign would read as a second branch. -->
                  <Git size={16} class="shrink-0 @max-[860px]/content:hidden" />
                  <Folder size={16} class="hidden shrink-0 @max-[860px]/content:block" />
                {:else}<Git size={16} class="shrink-0" />{/if}
                <!-- Beside the branch's switcher, only while the refs are hidden, the icon says it, and
                   gives the branch its room: no name, no chevron. -->
                <CutText
                  text={visibleText(name)}
                  tip
                  class={repo ? 'text-fg @max-[860px]/content:hidden' : 'text-fg'}
                />
                <ChevronDown size={12} class={repo ? 'shrink-0 @max-[860px]/content:hidden' : 'shrink-0'} />
              </Pressable>
            {/snippet}
          </Tip>
        {/snippet}
      </RepoMenu>
    {/if}
    {#if repo}
      <!-- Only while the refs are hidden: then nothing else in the tab switches the branch. -->
      <Pressable
        class="hidden h-[30px] min-w-[80px] shrink items-center gap-1 rounded-sm px-1.5 over:bg-hover aria-expanded:bg-hover @max-[860px]/content:flex"
        aria-haspopup="dialog"
        aria-expanded={gitUi.branches === repo.id}
        aria-label="{t('git.branch')}: {visibleText(repo.head?.label ?? '')}"
        onclick={branches}
        data-git-branch
      >
        <Branch size={16} class="shrink-0 text-muted" />
        <!-- The button keeps room for about five letters of it before anything else gives way. -->
        <CutText text={visibleText(repo.head?.label ?? '')} tip class="font-semibold" />
        {#if !(several || worktree)}
          {#if brief?.ahead}<SyncCount way="push" n={brief.ahead} class="text-label" />{/if}
          {#if brief?.behind}<SyncCount way="pull" n={brief.behind} class="text-label" />{/if}
        {/if}
        <ChevronDown size={12} class="shrink-0 text-muted" />
      </Pressable>
    {/if}
  </span>
  {#if repo}
    <!-- One Tab stop: the arrows go from tool to tool. -->
    <div
      role="toolbar"
      aria-label={t('git.tool.label')}
      class="flex shrink-0 items-center gap-3"
      {@attach roving}
    >
      {#each GROUPS as group, i (i)}
        <span class="flex items-center gap-0.5">
          {#each group as tool (tool)}
            {@const state = tools?.[tool]}
            {@const run = runningOf(repo, tool)}
            <ToolButton
              id={tool}
              icon={ICONS[tool]}
              label={t(LABELS[tool])}
              tip={state?.tip ?? ''}
              keys={KEYS[tool]}
              why={state?.why}
              running={run !== null}
              disabled={state === undefined || repo.busy(HOLDS[tool])}
              onclick={(e) => press(tool, e.currentTarget)}
              oncancel={cancelOf(run)}
            />
          {/each}
        </span>
      {/each}
      <span class="flex items-center">
        <ToolButton
          id="find"
          icon={Search}
          label={t('git.find.tool')}
          tip={filtered > 0
            ? t('git.find.filteredTip', { what: summaryOf(repo.find.conditions, repo.focus) })
            : t('git.find.toolTip')}
          keys={['Ctrl', 'F']}
          on={repo.find.shown}
          badge={filtered}
          onclick={toggleFind}
        />
      </span>
    </div>
    {#if repo.graph.busy && repo.graph.state === 'ready'}
      <!-- In the head at its end; in the plate at its start, where it grows, so no tool moves. -->
      <span
        class={['grid size-[30px] shrink-0 place-items-center', float ? 'order-first' : 'ml-auto']}
        data-git-graph-busy
      >
        <Spinner />
      </span>
    {/if}
    {#if finding}<FindStrip {projectId} {repo} />{/if}
  {/if}
</Bar>
