<script lang="ts">
  // The graph pane's head: 44 px at the top of the graph's island, in its flow, over the graph or a
  // file in its place. First where it stands: the repository or worktree it shows, where there is a
  // choice, and where the window leaves no room for the refs, the branch that is checked out (its
  // switcher; its counts are Pull's and Push's). Then the tools, one toolbar in groups parted by air:
  // the sync tools (Fetch, Pull, Push, or Publish without a remote), what makes (Branch, Stash, Pop),
  // the history (Undo, Redo), and at its end Find, latched on while its strip shows under the head,
  // how many kinds of condition filter in a pill after it. Each says its name as far as the head has
  // room (`tiers`), and what it has no room for at all is in a menu (⋯) before Find; the sync action
  // that is due says it longest, filled, or quieter while the commit column shows a main button of
  // its own that can run, so that one main button shows; Pull and Push keep their counts when not due. Where both the repository and the branch stand, the branch keeps the
  // words (five letters at least): the repository is a folder's icon alone, its name in its tooltip.
  import { Bar, CutText, IconButton, Menu, Pressable, Tip } from '$lib/components/ui';
  import { Branch, ChevronDown, Ellipsis, Folder, FolderGit2, Git, Search } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { git } from '$lib/git';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { dueOf, toolsOf, type Tool } from '$lib/git/tools';
  import { kindsOf } from '$lib/git/find';
  import { summaryOf } from './find/words';
  import { gitUi } from '$lib/git/ui.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { layout } from '$lib/stores';
  import { cn } from '$lib/utils';
  import { columnMainCanRun } from './mainAction';
  import RepoMenu from './RepoMenu.svelte';
  import ToolButton from './ToolButton.svelte';
  import {
    cancelOf,
    folded,
    groupGap,
    HISTORY,
    HOLDS,
    ICONS,
    KEYS,
    keysOf,
    LABELS,
    MAKE,
    named,
    pressTool,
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
  let several = $derived(git.repositories(projectId).length > 1);
  let worktree = $derived(view?.kind === 'worktree');
  let name = $derived(view ? git.nameOf(projectId, view) : '');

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
  /**
   * What makes the head wider or narrower but its own width: the tool that is due, the counts, the
   * repository picker, the branch, Find's count. Words, so that a state read again as it was is no
   * change.
   */
  let holds = $derived(
    JSON.stringify([
      [due?.tool, due?.n, look, groups[0]?.[0], countOf('pull')?.n, countOf('push')?.n],
      [several || worktree, name, repo?.head?.label, filtered, repo === null],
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

  /** The branches' list opens at the switcher (`GitTab` anchors it). */
  function branches() {
    if (repo) gitUi.branches = gitUi.branches === repo.id ? null : repo.id;
  }
</script>

<Bar
  inset="tools"
  gap={groupGap(tier)}
  data-measure="git-toolbar"
  data-git-toolbar
  data-tier={tier}
  {@attach fit}
>
  <!-- Where the head stands: the repository and, narrow, the branch, side by side as one group (wide,
       the repository alone, straight in the head's row). -->
  <span
    class="contents @max-[860px]/content:flex @max-[860px]/content:min-w-0 @max-[860px]/content:shrink @max-[860px]/content:items-center @max-[860px]/content:gap-0.5"
    data-git-where
  >
    {#if several || worktree}
      {@const kind = worktree ? t('git.worktree') : t('git.repository')}
      <!-- Short of room, its icon alone; its name in its tooltip. -->
      {@const alone = repo !== null && bare}
      <RepoMenu {projectId} where="tab" offset={7} alignOffset={0}>
        {#snippet trigger({ props })}
          <Tip text="{kind}: {visibleText(name)}">
            {#snippet children({ props: tip })}
              <Pressable
                {...props}
                {...tip}
                class={[
                  'flex h-[30px] min-w-0 shrink items-center gap-1.5 rounded-md px-2 text-muted over:bg-hover over:text-fg aria-expanded:bg-hover aria-expanded:text-fg @max-[860px]/content:px-[7px] glass-ghost glass-open',
                  alone && 'px-[7px]',
                ]}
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
                  class={cn(
                    'max-w-[200px] text-fg',
                    repo && '@max-[860px]/content:hidden',
                    alone && 'hidden',
                  )}
                />
                <ChevronDown
                  size={12}
                  class={cn('shrink-0', repo && '@max-[860px]/content:hidden', alone && 'hidden')}
                />
              </Pressable>
            {/snippet}
          </Tip>
        {/snippet}
      </RepoMenu>
    {/if}
    {#if repo}
      <!-- Only while the refs are hidden: then nothing else in the tab switches the branch. -->
      <Pressable
        class="hidden h-[30px] max-w-[220px] min-w-[80px] shrink items-center gap-1.5 rounded-md pr-1.5 pl-2 over:bg-hover aria-expanded:bg-hover @max-[860px]/content:flex glass-ghost glass-open"
        aria-haspopup="dialog"
        aria-expanded={gitUi.branches === repo.id}
        aria-label="{t('git.branch')}: {visibleText(repo.head?.label ?? '')}"
        onclick={branches}
        data-git-branch
      >
        <Branch size={16} class="shrink-0 text-muted" />
        <!-- The button keeps room for about five letters of it before anything else gives way. -->
        <CutText text={visibleText(repo.head?.label ?? '')} tip class="font-semibold" />
        <ChevronDown size={12} class="shrink-0 text-muted" />
      </Pressable>
    {/if}
  </span>
  {#if repo}
    <!-- One Tab stop: the arrows go from tool to tool, Find the last. -->
    <div
      role="toolbar"
      aria-label={t('git.tool.label')}
      class="flex min-w-0 flex-1 items-center"
      style:gap="{groupGap(tier)}px"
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
                  keys={KEYS[tool]}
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
                class="shrink-0"
                data-git-tool="more"
              />
            {/snippet}
          </Menu.Trigger>
          <Menu.Content width={240} align="start" offset={7} label={t('git.tool.more')}>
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
          </Menu.Content>
        </Menu.Root>
      {/if}
      <span class="ml-auto flex shrink-0 items-center" data-git-tools="find">
        <ToolButton
          id="find"
          icon={Search}
          label={t('git.find.tool')}
          tip={filtered > 0
            ? t('git.find.filteredTip', { what: summaryOf(repo.find.conditions, repo.focus) })
            : t('git.find.toolTip')}
          keys={['Ctrl', 'F']}
          words={named('find', tier, false)}
          on={repo.find.shown}
          badge={filtered}
          onclick={toggleFind}
        />
      </span>
    </div>
  {/if}
</Bar>
