<script lang="ts">
  // The graph pane's head: 44 px at the top of the graph's island, in its flow, over the graph or a
  // file in its place. First where it stands, a path of two steps (`Crumbs`): the repository or
  // worktree it shows, a picker of the project's repositories and that repository's worktrees with
  // New worktree…, then the branch that is checked out, which opens the branch menu (`BranchMenu`,
  // anchored by GitTab; Alt+B), both as the mouse's button goes down (ArrowDown opens them from the
  // keys). Then the tools, one toolbar in groups parted by air: the sync tools
  // (Fetch, Pull, Push, or Publish without a remote), what makes (Branch, Stash, Pop), the history
  // (Undo, Redo), and at its end Filters (the refs in a popover, `RefsFilters`; how many branches are
  // in Solo or hidden in a pill after it) and Find, latched on while its window shows over the graph,
  // how many kinds of condition filter in a pill after it. Each says its name as far as the head has
  // room (`tiers`), and what it has no room for at all is in a menu (⋯) before Filters (at the
  // shortest Filters too); the sync
  // action that is due says it longest, filled, or quieter while the commit column shows a main
  // button of its own that can run, so that one main button shows; Pull and Push keep their counts
  // when not due. Short of room the repository's name goes first: the step is its icon alone, its
  // name in its tooltip; the branch keeps about four letters of its own.
  import { Bar, Crumb, Crumbs, IconButton, Menu, pressOpen, Tip } from '$lib/components/ui';
  import { Branch, Ellipsis, Folder, FolderGit2, Git, ListFilter, Search } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { git } from '$lib/git';
  import { openWorktree } from '$lib/git/open';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { dueOf, toolsOf, type Tool } from '$lib/git/tools';
  import { kindsOf } from '$lib/git/find';
  import { summaryOf } from './find/words';
  import { gitUi } from '$lib/git/ui.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { capsOf } from '$lib/keys/chord';
  import { layout } from '$lib/stores';
  import { cn } from '$lib/utils';
  import { columnMainCanRun } from './mainAction';
  import RefsFilters from './RefsFilters.svelte';
  import RepoMenu from './RepoMenu.svelte';
  import ToolButton from './ToolButton.svelte';
  import {
    BRANCHES_CHORD,
    cancelOf,
    FILTERS_CHORD,
    capsOfTool,
    folded,
    GROUP_GAP,
    HISTORY,
    HOLDS,
    ICONS,
    keysOf,
    LABELS,
    LAST_TIER,
    MAKE,
    named,
    pressTool,
    primaryCaps,
    PUBLISH,
    roving,
    runningOf,
    SYNC,
    tiers,
    type Tier,
  } from './toolbar';

  /** Without `repo` (the repository cannot be read) another one can be chosen. */
  let { projectId, repo }: { projectId: string; repo: RepoState | null } = $props();
  const t = i18n.t;

  /** The checkout on screen, as it is listed: while another is read, the one that still shows. */
  let view = $derived(repo?.view ?? git.view(projectId, 'tab'));
  let worktree = $derived(view?.kind === 'worktree');
  let name = $derived(view ? git.nameOf(projectId, view) : '');
  let branch = $derived(visibleText(repo?.head?.label ?? ''));

  let detail = $derived(repo?.detail ?? null);
  let tools = $derived(repo ? toolsOf({ name, detail, refs: repo.refs, pull: gitUi.pull }) : null);
  let due = $derived(dueOf(detail, tools));
  /** One main button on screen: the due one is quieter beside the commit column's own. */
  let look = $derived<'primary' | 'quiet'>(
    repo && columnMainCanRun(repo, layout.panelShown) ? 'quiet' : 'primary',
  );
  /** Until the state is read the sync tools wait as they would stand with a remote. */
  let groups = $derived<readonly (readonly Tool[])[]>([
    detail && detail.remotes.length === 0 ? PUBLISH : SYNC,
    MAKE,
    HISTORY,
  ]);

  /** What Pull brings and Push sends, where there is a number. */
  function countOf(tool: Tool): { way: 'push' | 'pull'; n: number } | undefined {
    if (tool === 'pull') return { way: 'pull', n: detail?.brief.behind ?? 0 };
    if (tool === 'push') return { way: 'push', n: detail?.push && !detail.push.new ? detail.push.ahead : 0 };
    return undefined;
  }

  /** Kinds of condition Find filters by, the branches' focus among them. */
  let filtered = $derived(repo ? kindsOf(repo.find.conditions) + (repo.focus ? 1 : 0) : 0);

  let tier = $state<Tier>(0);
  /** The repository picker is its icon alone, its name in its tooltip. */
  let bare = $state(false);
  /** The tools the head has no room for, in its menu at the toolbar's end. */
  let menu = $derived(folded(tier, groups[0] ?? SYNC, due?.tool ?? null));
  let more = $state<HTMLButtonElement | null>(null);
  /** At its shortest the head has Filters in its menu too. */
  let filtersFolded = $derived(tier === LAST_TIER);
  /**
   * What makes the head wider or narrower but its own width: the tool that is due, the counts, the
   * repository picker, the branch; not Find's count, which stands over its icon. Words, so that a
   * state read again as it was is no change.
   */
  let holds = $derived(
    JSON.stringify([
      [due?.tool, due?.n, look, groups[0]?.[0], countOf('pull')?.n, countOf('push')?.n],
      [worktree, name, repo?.head?.label, filtered, repo?.focus?.names.length, repo === null],
    ]),
  );
  /** The head is measured again whenever what it holds changes (and whenever its own width does). */
  let fit = $derived.by(() => {
    void holds;
    return tiers((next, alone) => {
      tier = next;
      bare = alone;
    });
  });

  /** The tool Branch, whose popover opens at it. */
  let branchTool = $state<HTMLButtonElement | null>(null);

  function press(tool: Tool, anchor: HTMLElement) {
    if (repo) pressTool(repo, tool, anchor);
  }

  function toggleFind() {
    if (!repo) return;
    repo.centre = null;
    repo.find.toggle();
  }

  /** The branch menu opens at the branch's step (`GitTab` anchors it). */
  function branches() {
    if (repo) gitUi.branches = gitUi.branches === repo.id ? null : repo.id;
  }
  /** The step opens it as the mouse's button goes down, as the repository's menu beside it opens. */
  const branchesStep = pressOpen(branches, () => repo !== null && gitUi.branches === repo.id);

  let kind = $derived(worktree ? t('git.worktree') : t('git.repository'));

  function newWorktree() {
    if (repo)
      git.newWorktree({ projectId, repoId: repo.id, oncreated: (made) => openWorktree(projectId, made) });
  }
</script>

<Bar inset="tools" gap={GROUP_GAP} data-measure="git-toolbar" data-git-toolbar data-tier={tier} {@attach fit}>
  <!-- Where the head stands, its words on the island's 16 px line: the repository, a quiet link that
       gives way first, down to its icon (Git's sign where nothing can be read), then the branch, in
       the text's colour and bold as the branch checked out is everywhere, down to about five
       letters. -->
  <Crumbs class="ml-2.5 shrink" data-git-where>
    <RepoMenu
      {projectId}
      where="tab"
      worktrees={repo?.refs?.worktrees ?? []}
      onnewworktree={repo?.detail?.brief.head.oid ? newWorktree : undefined}
      offset={6}
      alignOffset={0}
    >
      {#snippet trigger({ props })}
        <Tip text="{kind}: {visibleText(name)}">
          {#snippet children({ props: tip })}
            <Crumb
              {...props}
              {...tip}
              text={visibleText(name)}
              icon={worktree ? FolderGit2 : repo ? Folder : Git}
              chevron
              bare={repo !== null && bare}
              class={cn('max-w-[200px] shrink-[999]', !(repo !== null && bare) && 'min-w-[62px]')}
              aria-label="{kind}: {name}"
              data-git-repository
            />
          {/snippet}
        </Tip>
      {/snippet}
    </RepoMenu>
    {#if repo}
      <Tip text="{t('git.branch')}: {branch}" keys={capsOf(BRANCHES_CHORD)}>
        {#snippet children({ props: tip })}
          <Crumb
            {...tip}
            sep="/"
            text={branch}
            icon={Branch}
            chevron
            current
            {...branchesStep}
            class="max-w-[240px] min-w-[60px]"
            aria-haspopup="dialog"
            aria-expanded={gitUi.branches === repo.id}
            aria-label="{t('git.branch')}: {branch}"
            data-git-branch
          />
        {/snippet}
      </Tip>
    {/if}
  </Crumbs>
  {#if repo}
    <!-- One Tab stop: the arrows go from tool to tool, Find the last. -->
    <div
      role="toolbar"
      aria-label={t('git.tool.label')}
      class="flex min-w-0 flex-1 items-center"
      style:gap="{GROUP_GAP}px"
      {@attach roving}
    >
      {#each groups as group (group)}
        {@const shown = group.filter((tool) => !menu.includes(tool))}
        {#if shown.length > 0}<span class="flex shrink-0 items-center gap-0.5" data-git-tools={group[0]}>
            {#each shown as tool (tool)}
              {@const state = tools?.[tool]}
              {@const run = runningOf(repo, tool)}
              {@const isDue = due?.tool === tool}
              {#if tool === 'branch'}
                <ToolButton
                  bind:ref={branchTool}
                  id={tool}
                  icon={ICONS[tool]}
                  label={t(LABELS[tool])}
                  tip={state?.tip ?? ''}
                  words={named(tool, tier, false)}
                  why={state?.why}
                  running={run !== null}
                  disabled={state === undefined || repo.busy(HOLDS[tool])}
                  aria-haspopup="dialog"
                  aria-expanded={branchTool !== null && gitUi.newBranch?.anchor === branchTool}
                  onclick={(e) => press(tool, e.currentTarget)}
                  oncancel={cancelOf(run)}
                />
              {:else}
                <ToolButton
                  id={tool}
                  icon={ICONS[tool]}
                  label={t(LABELS[tool])}
                  tip={state?.tip ?? ''}
                  keys={capsOfTool(tool)}
                  word={isDue ? { look, count: countOf(tool) } : undefined}
                  words={named(tool, tier, isDue)}
                  count={isDue ? undefined : countOf(tool)}
                  why={state?.why}
                  running={run !== null}
                  disabled={state === undefined || repo.busy(HOLDS[tool])}
                  onclick={(e) => press(tool, e.currentTarget)}
                  oncancel={cancelOf(run)}
                />
              {/if}
            {/each}
          </span>{/if}
      {/each}
      {#if menu.length > 0}
        <!-- Short of room for them all: the rest in a menu, each with its keys, off with its reason. -->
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
                class="shrink-0"
                data-git-tool="more"
              />
            {/snippet}
          </Menu.Trigger>
          <Menu.Content width={240} align="start" label={t('git.tool.more')}>
            {#each menu as tool (tool)}
              {@const state = tools?.[tool]}
              <Menu.Item
                icon={ICONS[tool]}
                keys={keysOf(tool)}
                why={state?.why}
                tip={state?.tip || undefined}
                busy={runningOf(repo, tool) !== null}
                disabled={state === undefined || repo.busy(HOLDS[tool])}
                onselect={() => {
                  if (more) press(tool, more);
                }}
              >
                {t(LABELS[tool])}
              </Menu.Item>
            {/each}
            {#if filtersFolded}
              <Menu.Divider />
              <Menu.Item
                icon={ListFilter}
                keys={capsOf(FILTERS_CHORD).join(' ')}
                onselect={() => (gitUi.refs = repo.id)}
              >
                {t('git.tool.filters')}
              </Menu.Item>
            {/if}
          </Menu.Content>
        </Menu.Root>
      {/if}
      <!-- What the graph shows: the refs (Solo, Hide) and Find, one group at the head's end. -->
      <span class="ml-auto flex shrink-0 items-center gap-0.5" data-git-tools="find">
        <RefsFilters
          {projectId}
          {repo}
          words={named('filters', tier, false)}
          folded={filtersFolded ? more : null}
        />
        <ToolButton
          id="find"
          icon={Search}
          label={t('git.find.tool')}
          tip={filtered > 0
            ? t('git.find.filteredTip', { what: summaryOf(repo.find.conditions, repo.focus) })
            : t('git.find.toolTip')}
          keys={primaryCaps('KeyF')}
          words={named('find', tier, false)}
          on={repo.find.shown}
          badge={filtered}
          onclick={toggleFind}
        />
      </span>
    </div>
  {/if}
</Bar>
