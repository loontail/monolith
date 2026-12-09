<script lang="ts">
  // The graph pane's head: 44 px at the top of the graph's island, in its flow, over the graph (a file
  // opened in the graph's place takes the head's room too). Its tools, one toolbar in groups parted by
  // air: Filters at its start, over the column of names it filters (the refs in a popover of groups,
  // each group's list in a popover beside it, `RefsFilters`; how many branches are in Solo or hidden
  // in a pill after it), the sync tools (Fetch, Pull, Push, or Publish without a remote), what makes
  // (Branch, Stash, Pop), the history (Undo, Redo), and Find alone at its end, latched on while its
  // window shows over the graph, how many kinds of condition filter in a pill after it. Which
  // repository it shows is picked in the right column's head (Changes); only where none can be read
  // does this head have the picker, alone. Each tool says its name as far as the head has room
  // (`tiers`), and what it has no room for at all is in a menu (⋯) after the history (at the
  // shortest Filters too); the sync action that is due says it longest, filled, or quieter while the
  // commit column shows a main button of its own that can run, so that one main button shows; Pull
  // and Push keep their counts when not due. A debug build's variant lab lays the head out other ways
  // (`gittoolbar`): b, the tools at the start and Filters and a field-like Find at the end; c, the
  // tools in the middle between Filters and Find.
  import { Bar, Crumb, Crumbs, CutText, IconButton, Keys, Menu, Pressable, Tip } from '$lib/components/ui';
  import { Ellipsis, FolderGit2, Git, ListFilter, Search } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { labVariant } from '$lib/dev/lab.svelte';
  import { git } from '$lib/git';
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

  /** How the head is laid out: the variant lab's choice in a debug build, else 'a'. */
  let shape = $derived(labVariant('gittoolbar'));

  /** The checkout on screen, as it is listed: while another is read, the one that still shows. */
  let view = $derived(repo?.view ?? git.view(projectId, 'tab'));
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
  /** The tools the head has no room for, in its menu after the history. */
  let menu = $derived(folded(tier, groups[0] ?? SYNC, due?.tool ?? null));
  let more = $state<HTMLButtonElement | null>(null);
  /** At its shortest the head has Filters in its menu too. */
  let filtersFolded = $derived(tier === LAST_TIER);
  /**
   * What makes the head wider or narrower but its own width: the tool that is due, the counts,
   * Find's field, the layout; not Find's count, which stands over its icon. Words, so that a state
   * read again as it was is no change.
   */
  let holds = $derived(
    JSON.stringify([
      [due?.tool, due?.n, look, groups[0]?.[0], countOf('pull')?.n, countOf('push')?.n],
      [filtered, repo?.focus?.names.length, repo === null, shape],
    ]),
  );
  /** The head is measured again whenever what it holds changes (and whenever its own width does). */
  let fit = $derived.by(() => {
    void holds;
    return tiers((next) => {
      tier = next;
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

  let kind = $derived(worktree ? t('git.worktree') : t('git.repository'));
  let findTip = $derived(
    repo && filtered > 0
      ? t('git.find.filteredTip', { what: summaryOf(repo.find.conditions, repo.focus) })
      : t('git.find.toolTip'),
  );
</script>

<!-- Filters: the refs, in a popover of their groups; in the head's ⋯ at its shortest, no room taken. -->
{#snippet filters(shown: RepoState, align: 'start' | 'end')}
  <span class={filtersFolded ? 'contents' : 'flex shrink-0 items-center'} data-git-tools="filters">
    <RefsFilters
      {projectId}
      repo={shown}
      words={named('filters', tier, false)}
      folded={filtersFolded ? more : null}
      {align}
    />
  </span>
{/snippet}

<!-- Find: a tool, or (lab b) a box that looks like the field it opens. -->
{#snippet find(shown: RepoState)}
  <span class={cn('flex shrink-0 items-center', shape !== 'b' && 'ml-auto')} data-git-tools="find">
    {#if shape === 'b'}
      <Tip text={findTip} keys={primaryCaps('KeyF')}>
        {#snippet children({ props })}
          <Pressable
            {...props}
            pressed={shown.find.shown}
            class={cn(
              'flex h-8 shrink-0 items-center gap-2 rounded-nested border border-edge bg-(--field) pr-1.5 pl-[9px] text-row text-faint transition-colors glass-field over:border-edge-focus aria-pressed:border-edge-focus aria-pressed:text-muted glass:pl-2.5',
              tier === 0 ? 'w-[200px]' : tier < 4 ? 'w-[120px]' : 'w-8 justify-center px-0 glass:px-0',
            )}
            aria-label={t('git.find.tool')}
            onclick={toggleFind}
            data-git-tool="find"
          >
            <Search size={14} class="shrink-0" />
            {#if tier < 4}<CutText text={t('git.find.tool')} class="flex-1 text-left" />{/if}
            <!-- How many kinds of condition filter, in the text's colour, before its keys. -->
            {#if filtered > 0}
              <span class="shrink-0 font-semibold text-fg tabular-nums" data-git-tool-badge>{filtered}</span>
            {/if}
            {#if tier === 0}<Keys keys={primaryCaps('KeyF')} size="sm" tone="muted" />{/if}
          </Pressable>
        {/snippet}
      </Tip>
    {:else}
      <ToolButton
        id="find"
        icon={Search}
        label={t('git.find.tool')}
        tip={findTip}
        keys={primaryCaps('KeyF')}
        words={named('find', tier, false)}
        on={shown.find.shown}
        badge={filtered}
        onclick={toggleFind}
      />
    {/if}
  </span>
{/snippet}

<Bar
  inset="tools"
  gap={GROUP_GAP}
  data-measure="git-toolbar"
  data-git-toolbar
  data-git-layout={shape === 'a' ? undefined : shape}
  data-tier={tier}
  {@attach fit}
>
  {#if repo}
    <!-- One Tab stop: the arrows go from tool to tool, Filters the first, Find the last. -->
    <div
      role="toolbar"
      aria-label={t('git.tool.label')}
      class="flex min-w-0 flex-1 items-center"
      style:gap="{GROUP_GAP}px"
      {@attach roving}
    >
      {#if shape !== 'b'}{@render filters(repo, 'start')}{/if}
      {#each groups as group, i (group)}
        {@const shown = group.filter((tool) => !menu.includes(tool))}
        {#if shown.length > 0}<span
            class={cn('flex shrink-0 items-center gap-0.5', shape === 'c' && i === 0 && 'ml-auto')}
            data-git-tools={group[0]}
          >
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
      {#if shape === 'b'}
        <span class="ml-auto flex shrink-0 items-center" style:gap="{GROUP_GAP}px">
          {@render filters(repo, 'end')}
          {@render find(repo)}
        </span>
      {:else}
        {@render find(repo)}
      {/if}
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
                class="max-w-[200px] min-w-[62px] shrink-[999]"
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
