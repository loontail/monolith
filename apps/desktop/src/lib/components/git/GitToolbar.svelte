<script lang="ts">
  // The graph pane's head: 44 px at the top of the graph's island, in its flow, over the graph (a file
  // opened in the graph's place takes the head's room too). One toolbar of the Git tools, each an
  // icon (`ToolButton`) whose name, what it does and its keys are its tooltip, in groups parted by a
  // hairline from the head's start: the sync tools (Fetch, Pull, Push, or Publish without a remote),
  // what makes (Branch, Stash, Pop) and the history (Undo, Redo); at its end Filters (the refs in a
  // popover of groups, `RefsFilters`) and Find (its window over the graph, latched on while it
  // shows). The tools carry no counts or marks of a state: their tooltips say it. Short of room for
  // every tool (the smallest window, the side bar and the right column open), the history and then
  // what makes go into a menu (⋯) after the sync tools (`foldsFor`). Which repository it shows is picked in the
  // right column's head (Changes); only where none can be read does this head have the picker,
  // alone.
  import type { Attachment } from 'svelte/attachments';
  import { Bar, Crumb, Crumbs, IconButton, Menu, Tip } from '$lib/components/ui';
  import { Ellipsis, FolderGit2, Git, Search } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { git } from '$lib/git';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { toolsOf, type Tool } from '$lib/git/tools';
  import { kindsOf } from '$lib/git/find';
  import { summaryOf } from './find/words';
  import { gitUi } from '$lib/git/ui.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import LiveFailure from './LiveFailure.svelte';
  import RefsFilters from './RefsFilters.svelte';
  import RepoMenu from './RepoMenu.svelte';
  import ToolButton from './ToolButton.svelte';
  import {
    cancelOf,
    capsOfTool,
    foldsFor,
    HISTORY,
    HOLDS,
    ICONS,
    keysOf,
    LABELS,
    MAKE,
    pressTool,
    primaryCaps,
    PUBLISH,
    roving,
    runningOf,
    SYNC,
  } from './toolbar';

  /** Without `repo` (the repository cannot be read) another one can be chosen. */
  let { projectId, repo }: { projectId: string; repo: RepoState | null } = $props();
  const t = i18n.t;

  /** The checkout on screen, as it is listed: while another is read, the one that still shows. */
  let view = $derived(repo?.view ?? git.view(projectId, 'tab'));
  let worktree = $derived(view?.kind === 'worktree');
  let name = $derived(view ? git.nameOf(projectId, view) : '');

  let detail = $derived(repo?.detail ?? null);
  let tools = $derived(repo ? toolsOf({ name, detail, refs: repo.refs, pull: gitUi.pull }) : null);
  /** Until the state is read the sync tools wait as they would stand with a remote. */
  let sync = $derived<readonly Tool[]>(detail && detail.remotes.length === 0 ? PUBLISH : SYNC);
  let groups = $derived<readonly (readonly Tool[])[]>([sync, MAKE, HISTORY]);

  /** Px the toolbar has, read whenever its width changes. */
  let room = $state(0);
  const measure: Attachment<HTMLElement> = (bar) => {
    const read = () => (room = bar.clientWidth);
    read();
    const sizes = new ResizeObserver(read);
    sizes.observe(bar);
    return () => sizes.disconnect();
  };
  let folds = $derived(
    foldsFor(
      groups.map((group) => group.length),
      room,
    ),
  );
  let shownGroups = $derived(groups.slice(0, groups.length - folds));
  /** The tools the head has no room for, in its menu. */
  let menu = $derived(groups.slice(groups.length - folds).flat());
  let more = $state<HTMLButtonElement | null>(null);

  /** Kinds of condition Find filters by, the branches' focus among them. */
  let filtered = $derived(repo ? kindsOf(repo.find.conditions) + (repo.focus ? 1 : 0) : 0);

  /** The tool Branch, whose popover opens at it. */
  let branchTool = $state<HTMLButtonElement | null>(null);
  /** The tool Fetch: what read the remotes and failed says so at it. */
  let fetchTool = $state<HTMLButtonElement | null>(null);
  let fetchFailed = $derived(
    repo?.failure && (repo.failure.op.op === 'fetch' || repo.failure.op.op === 'prune') ? repo.failure : null,
  );
  /** The head's place among those that show an operation. */
  const place = {};
  $effect(() => {
    if (repo && fetchFailed && fetchTool) return repo.live.show(fetchFailed.op, place);
  });

  function press(tool: Tool, anchor: HTMLElement) {
    if (repo) pressTool(repo, tool, anchor);
  }

  function toggleFind() {
    if (!repo) return;
    repo.centre = null;
    repo.find.toggle();
  }

  let kind = $derived(worktree ? t('git.worktree') : t('git.repository'));
  let findTip = $derived(
    repo && filtered > 0
      ? t('git.find.filteredTip', { what: summaryOf(repo.find.conditions, repo.focus) })
      : t('git.find.toolTip'),
  );
</script>

<!-- One tool: its icon and its state. -->
{#snippet tool(shown: RepoState, id: Tool)}
  {@const state = tools?.[id]}
  {@const run = runningOf(shown, id)}
  {#if id === 'branch'}
    <ToolButton
      bind:ref={branchTool}
      {id}
      icon={ICONS[id]}
      label={t(LABELS[id])}
      tip={state?.tip ?? ''}
      why={state?.why}
      running={run !== null}
      disabled={state === undefined || shown.busy(HOLDS[id])}
      aria-haspopup="dialog"
      aria-expanded={branchTool !== null && gitUi.newBranch?.anchor === branchTool}
      onclick={(e) => press(id, e.currentTarget)}
      oncancel={cancelOf(run)}
    />
  {:else if id === 'fetch'}
    <ToolButton
      bind:ref={fetchTool}
      {id}
      icon={ICONS[id]}
      label={t(LABELS[id])}
      tip={state?.tip ?? ''}
      keys={capsOfTool(id)}
      why={state?.why}
      running={run !== null}
      disabled={state === undefined || shown.busy(HOLDS[id])}
      onclick={(e) => press(id, e.currentTarget)}
      oncancel={cancelOf(run)}
    />
  {:else}
    <ToolButton
      {id}
      icon={ICONS[id]}
      label={t(LABELS[id])}
      tip={state?.tip ?? ''}
      keys={capsOfTool(id)}
      why={state?.why}
      running={run !== null}
      disabled={state === undefined || shown.busy(HOLDS[id])}
      onclick={(e) => press(id, e.currentTarget)}
      oncancel={cancelOf(run)}
    />
  {/if}
{/snippet}

<!-- What the head has no room for: each with its keys, off with its reason. -->
{#snippet moreMenu(shown: RepoState)}
  <Menu.Root kind="action">
    <Menu.Trigger>
      {#snippet child({ props })}
        <IconButton
          {...props}
          bind:ref={more}
          label={t('git.tool.more')}
          icon={Ellipsis}
          size="lg"
          corner="nested"
          data-git-tool="more"
        />
      {/snippet}
    </Menu.Trigger>
    <Menu.Content width={240} align="start" label={t('git.tool.more')}>
      {#each menu as id (id)}
        {@const state = tools?.[id]}
        <Menu.Item
          icon={ICONS[id]}
          keys={keysOf(id)}
          why={state?.why}
          tip={state?.tip || undefined}
          busy={runningOf(shown, id) !== null}
          disabled={state === undefined || shown.busy(HOLDS[id])}
          onselect={() => {
            if (more) press(id, more);
          }}
        >
          {t(LABELS[id])}
        </Menu.Item>
      {/each}
    </Menu.Content>
  </Menu.Root>
{/snippet}

{#if repo && fetchFailed && fetchTool && repo.live.holds(fetchFailed.op, place)}
  <LiveFailure {projectId} {repo} op={fetchFailed.op} failure={fetchFailed.failure} anchor={fetchTool} />
{/if}

<Bar inset="tools" data-measure="git-toolbar" data-git-toolbar data-git-folds={folds}>
  {#if repo}
    <!-- One Tab stop: the arrows go from tool to tool, Fetch (or Publish) the first, Find the last.
         The groups 2 px apart inside, a hairline between them; Filters and Find at the head's end. -->
    <div
      role="toolbar"
      aria-label={t('git.tool.label')}
      class="flex min-w-0 flex-1 items-center"
      {@attach roving}
      {@attach measure}
    >
      {#each shownGroups as group, index (group)}
        {#if index > 0}<span class="rule" role="separator" aria-orientation="vertical"></span>{/if}
        <span class="flex shrink-0 items-center gap-0.5" data-git-tools={group[0]}>
          {#each group as id (id)}{@render tool(repo, id)}{/each}
        </span>
      {/each}
      {#if menu.length > 0}
        <span class="rule" role="separator" aria-orientation="vertical"></span>
        {@render moreMenu(repo)}
      {/if}
      <span class="ml-auto flex shrink-0 items-center gap-0.5 pl-3" data-git-tools="find">
        <RefsFilters {projectId} {repo} />
        <ToolButton
          id="find"
          icon={Search}
          label={t('git.find.tool')}
          tip={findTip}
          keys={primaryCaps('KeyF')}
          on={repo.find.shown}
          onclick={toggleFind}
        />
      </span>
    </div>
  {:else}
    <!-- Nothing can be read: the picker of the project's repositories alone, its icon Git's sign. -->
    <Crumbs class="ml-2.5 shrink" data-git-where>
      <RepoMenu {projectId} where="tab" offset={6} alignOffset={0}>
        {#snippet trigger({ props })}
          <Tip text="{kind}: {visibleText(name)}">
            {#snippet children({ props: tip })}
              <Crumb
                {...props}
                {...tip}
                text={visibleText(name)}
                icon={worktree ? FolderGit2 : Git}
                chevron
                class="max-w-pick min-w-stub shrink-[999]"
                aria-label="{kind}: {name}"
                data-git-repository
              />
            {/snippet}
          </Tip>
        {/snippet}
      </RepoMenu>
    </Crumbs>
  {/if}
</Bar>

<style>
  /* A hairline between two groups, in the lines' tone: 16 px of the tools' 32, at their middle, 8 px
     of air each side (`foldsFor` counts it). */
  .rule {
    flex: none;
    width: 1px;
    height: calc(var(--spacing) * 4);
    margin: 0 calc(var(--spacing) * 2);
    background: var(--line);
  }
  @media (forced-colors: active) {
    .rule {
      background: CanvasText;
    }
  }
</style>
