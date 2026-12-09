<script lang="ts">
  // The graph pane's head: 44 px at the top of the graph's island, in its flow, over the graph (a file
  // opened in the graph's place takes the head's room too). One toolbar of the Git tools: the sync
  // tools (Fetch, Pull, Push, or Publish without a remote), what makes (Branch, Stash, Pop), the
  // history (Undo, Redo), Filters (the refs in a popover of groups, `RefsFilters`) and Find (its window
  // over the graph, latched on while it shows, how many kinds of condition filter in it). How they
  // stand is the head's shape (`Shape`, the variant lab's `gittoolbar`; 'a' ships):
  // - a, plates: each group one plate from the head's start, [Fetch Pull Push] [Branch Stash Pop]
  //   [Undo Redo], its tools segments of it, and at its end Filters and Find one field; the due one's
  //   count in ink;
  // - b, one main action: the sync action that matters now (the due one, else Fetch) the one button
  //   with words, its menu holding the others; the rest icons; Filters an icon and Find a field;
  // - c, tiles: each tool its icon over its name, the groups in the head's middle parted by hairlines,
  //   Filters and Find tiles at its end;
  // - d, a command bar: Find a wide field with Filters docked at its end, the sync tools before it and
  //   what makes and the history after it, icons.
  // Each says its names as far as the head has room (`tiers` over the shape's `LADDERS`), and what it
  // has no room for at all is in a menu (⋯). The sync action that is due (`dueOf`) says it longest; a
  // filled one is quieter while the commit column shows a main button of its own that can run, so
  // that one main button shows. Which repository it shows is picked in the right column's head
  // (Changes); only where none can be read does this head have the picker, alone.
  import { Bar, Crumb, Crumbs, CutText, IconButton, Keys, Menu, Pressable, Tip } from '$lib/components/ui';
  import { ChevronDown, Ellipsis, FolderGit2, Git, ListFilter, Search } from '$lib/components/ui/icons';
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
  import SyncCount from './SyncCount.svelte';
  import ToolButton, { type ToolLook } from './ToolButton.svelte';
  import ToolLookScope from './ToolLookScope.svelte';
  import ToolPlate from './ToolPlate.svelte';
  import {
    cancelOf,
    FILTERS_CHORD,
    capsOfTool,
    GROUP_GAP,
    HISTORY,
    HOLDS,
    ICONS,
    keysOf,
    LABELS,
    LADDERS,
    MAKE,
    pressTool,
    primaryCaps,
    PUBLISH,
    roving,
    runningOf,
    shapeOf,
    SYNC,
    tiers,
    type FindForm,
    type Tier,
  } from './toolbar';

  /** Without `repo` (the repository cannot be read) another one can be chosen. */
  let { projectId, repo }: { projectId: string; repo: RepoState | null } = $props();
  const t = i18n.t;

  let shape = $derived(shapeOf(labVariant('gittoolbar')));
  let ladder = $derived(LADDERS[shape]);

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
  let sync = $derived<readonly Tool[]>(detail && detail.remotes.length === 0 ? PUBLISH : SYNC);
  let groups = $derived<readonly (readonly Tool[])[]>([sync, MAKE, HISTORY]);

  /** What Pull brings and Push sends, where there is a number. */
  function countOf(tool: Tool): { way: 'push' | 'pull'; n: number } | undefined {
    if (tool === 'pull') return { way: 'pull', n: detail?.brief.behind ?? 0 };
    if (tool === 'push') return { way: 'push', n: detail?.push && !detail.push.new ? detail.push.ahead : 0 };
    return undefined;
  }

  /** Kinds of condition Find filters by, the branches' focus among them. */
  let filtered = $derived(repo ? kindsOf(repo.find.conditions) + (repo.focus ? 1 : 0) : 0);

  let tier = $state<Tier>(0);
  /** The tools the head has no room for, in its menu. */
  let menu = $derived(ladder.folded(tier, sync, due?.tool ?? null));
  let more = $state<HTMLButtonElement | null>(null);
  /** At its shortest the head has Filters in its menu too. */
  let filtersFolded = $derived(ladder.filtersFolded(tier));
  let findForm = $derived<FindForm>(ladder.find(tier));
  /**
   * What makes the head wider or narrower but its own width: its shape, the tool that is due, the
   * counts, Filters' pill, Find's figure. Words, so that a state read again as it was is no change.
   */
  let holds = $derived(
    JSON.stringify([
      shape,
      [due?.tool, due?.n, look, sync[0], countOf('pull')?.n, countOf('push')?.n],
      [filtered, repo?.focus?.names.length, repo === null],
    ]),
  );
  /** The head is measured again whenever what it holds changes (and whenever its own width does). */
  let fit = $derived.by(() => {
    void holds;
    return tiers((next) => {
      tier = next;
    }, ladder.last);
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

  /** The tools of a group the head shows, not those in its menu. */
  const shownOf = (group: readonly Tool[]) => group.filter((tool) => !menu.includes(tool));

  // ---- b: the main action ----

  /** The sync action b's main button runs: the due one, else Fetch (Publish without a remote). */
  let main = $derived<Tool>(due?.tool ?? sync[0] ?? 'fetch');
  /** The other sync tools, in its menu. */
  let mainMenu = $derived(sync.filter((tool) => tool !== main));
  let syncMenu = $state<HTMLButtonElement | null>(null);
</script>

<!-- One tool, drawn as `look` says: its state, its count, the due one's word. -->
{#snippet tool(shown: RepoState, id: Tool, toolLook: ToolLook, lead: boolean = false)}
  {@const state = tools?.[id]}
  {@const run = runningOf(shown, id)}
  {@const isDue = due?.tool === id}
  {@const worded = isDue || lead}
  {#if id === 'branch'}
    <ToolButton
      bind:ref={branchTool}
      {id}
      look={toolLook}
      icon={ICONS[id]}
      label={t(LABELS[id])}
      tip={state?.tip ?? ''}
      words={ladder.named(id, tier, false)}
      why={state?.why}
      running={run !== null}
      disabled={state === undefined || shown.busy(HOLDS[id])}
      aria-haspopup="dialog"
      aria-expanded={branchTool !== null && gitUi.newBranch?.anchor === branchTool}
      onclick={(e) => press(id, e.currentTarget)}
      oncancel={cancelOf(run)}
    />
  {:else}
    <ToolButton
      {id}
      look={toolLook}
      icon={ICONS[id]}
      label={t(LABELS[id])}
      tip={state?.tip ?? ''}
      keys={capsOfTool(id)}
      word={worded ? { look: isDue ? look : 'quiet', count: countOf(id), due: isDue } : undefined}
      words={ladder.named(id, tier, worded)}
      count={worded ? undefined : countOf(id)}
      why={state?.why}
      running={run !== null}
      disabled={state === undefined || shown.busy(HOLDS[id])}
      onclick={(e) => press(id, e.currentTarget)}
      oncancel={cancelOf(run)}
    />
  {/if}
{/snippet}

<!-- Short of room for them all: the rest in a menu, each with its keys, off with its reason. -->
{#snippet moreMenu(shown: RepoState, moreLook: ToolLook = 'ghost')}
  {#if menu.length > 0 || filtersFolded}
    <Menu.Root kind="action">
      <Menu.Trigger>
        {#snippet child({ props })}
          {#if moreLook === 'ghost'}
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
          {:else}
            <ToolButton
              onclick={() => {}}
              {...props}
              bind:ref={more}
              id="more"
              domId={typeof props.id === 'string' ? props.id : undefined}
              look={moreLook}
              icon={Ellipsis}
              label={t('git.tool.more')}
              tip=""
            />
          {/if}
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
        {#if filtersFolded}
          {#if menu.length > 0}<Menu.Divider />{/if}
          <Menu.Item
            icon={ListFilter}
            keys={capsOf(FILTERS_CHORD).join(' ')}
            onselect={() => (gitUi.refs = shown.id)}
          >
            {t('git.tool.filters')}
          </Menu.Item>
        {/if}
      </Menu.Content>
    </Menu.Root>
  {/if}
{/snippet}

<!-- Filters: the refs, in a popover of their groups; in the head's ⋯ at its shortest, no room taken. -->
{#snippet filters(shown: RepoState, filtersLook: ToolLook)}
  <ToolLookScope look={filtersLook}>
    <RefsFilters
      {projectId}
      repo={shown}
      words={ladder.named('filters', tier, false)}
      folded={filtersFolded ? more : null}
    />
  </ToolLookScope>
{/snippet}

<!-- How many kinds of condition Find filters by: a pill after its name. -->
{#snippet findCount()}
  {#if filtered > 0}
    <span class="find-count tabular-nums" data-git-tool-badge>{filtered}</span>
  {/if}
{/snippet}

<!-- Find, the part of a field that opens its window: its icon, its name, its keys as `form` says. -->
{#snippet findPart(shown: RepoState, form: FindForm, own: string, tile: boolean = false)}
  <Tip text={findTip} keys={primaryCaps('KeyF')}>
    {#snippet children({ props })}
      <Pressable
        {...props}
        pressed={shown.find.shown}
        class={own}
        aria-label={t('git.find.tool')}
        onclick={toggleFind}
        data-git-tool="find"
      >
        {#if tile}
          <!-- Its icon over its name, the count over the icon's corner. -->
          <span
            class="find-glyph relative grid size-4 shrink-0 place-items-center"
            data-badged={filtered > 0 || undefined}
          >
            <Search size={16} />
            {#if filtered > 0}<span class="find-badge tabular-nums" data-git-tool-badge>{filtered}</span>{/if}
          </span>
          {#if form !== 'icon'}<span class="whitespace-nowrap">{t('git.find.tool')}</span>{/if}
        {:else}
          <Search size={16} class="shrink-0" />
          {#if form !== 'icon'}<CutText text={t('git.find.tool')} class="min-w-0 flex-1 text-left" />{/if}
          {@render findCount()}
          {#if form === 'long'}<Keys keys={primaryCaps('KeyF')} size="sm" tone="muted" />{/if}
        {/if}
      </Pressable>
    {/snippet}
  </Tip>
{/snippet}

<!-- Find alone, a box that looks like the field it opens (b): 200 wide with its keys, 120 without,
     then its icon alone. -->
{#snippet findField(shown: RepoState)}
  <span class="flex shrink-0 items-center" data-git-tools="find">
    {@render findPart(
      shown,
      findForm,
      cn(
        'find flex h-8 shrink-0 items-center gap-2 rounded-nested border border-edge bg-(--field) pr-1.5 pl-[9px] text-row text-faint transition-colors glass-field over:border-edge-focus aria-pressed:border-edge-focus aria-pressed:text-muted glass:pl-2.5',
        findForm === 'long'
          ? 'w-[200px]'
          : findForm === 'short'
            ? 'w-[120px]'
            : filtered > 0
              ? 'gap-1.5 px-2 glass:px-2'
              : 'w-8 justify-center px-0 glass:px-0',
      ),
    )}
  </span>
{/snippet}

<Bar
  inset="tools"
  gap={GROUP_GAP}
  data-measure="git-toolbar"
  data-git-toolbar
  data-git-shape={shape}
  data-tier={tier}
  {@attach fit}
>
  {#if repo}
    {#if shape === 'a'}
      <!-- Plates: each group one plate, 8 apart; Filters and Find one field at the end. One Tab stop:
           the arrows go from tool to tool, Fetch (or Publish) the first, Find the last. -->
      <div
        role="toolbar"
        aria-label={t('git.tool.label')}
        class="flex min-w-0 flex-1 items-center gap-2"
        {@attach roving}
      >
        {#each groups as group (group)}
          {@const shown = shownOf(group)}
          {#if shown.length > 0}
            <ToolPlate data-git-tools={group[0]}>
              {#each shown as id (id)}{@render tool(repo, id, 'seg')}{/each}
            </ToolPlate>
          {/if}
        {/each}
        {#if menu.length > 0 || filtersFolded}
          <ToolPlate data-git-tools="more">{@render moreMenu(repo, 'seg')}</ToolPlate>
        {/if}
        <ToolPlate field class="ml-auto" data-git-tools="find">
          {#if !filtersFolded}{@render filters(repo, 'seg')}{/if}
          {@render findPart(
            repo,
            findForm,
            cn(
              'find git-seg relative flex h-full shrink-0 items-center gap-2 rounded-sm text-row text-faint over:text-muted aria-pressed:text-fg glass-ghost focus-inset',
              findForm === 'long'
                ? 'w-[188px] pr-1 pl-2'
                : findForm === 'short'
                  ? 'w-[112px] pr-2 pl-2'
                  : filtered > 0
                    ? 'gap-1.5 px-1.5'
                    : 'w-7 justify-center',
            ),
          )}
        </ToolPlate>
      </div>
    {:else if shape === 'b'}
      <!-- One main action: the sync action that matters now, the one button with words, its menu the
           others; the rest icons; Filters an icon and Find a field at the end. -->
      <div
        role="toolbar"
        aria-label={t('git.tool.label')}
        class="flex min-w-0 flex-1 items-center gap-3"
        {@attach roving}
      >
        <span class="flex shrink-0 items-center gap-1" data-git-tools={sync[0]}>
          {@render tool(repo, main, 'ghost', true)}
          {#if mainMenu.length > 0}
            <Menu.Root kind="action">
              <Menu.Trigger>
                {#snippet child({ props })}
                  <IconButton
                    {...props}
                    bind:ref={syncMenu}
                    label={t('git.tool.sync')}
                    icon={ChevronDown}
                    iconSize={14}
                    size="lg"
                    variant="outline"
                    corner="nested"
                    class="shrink-0"
                    data-git-tool="sync"
                  />
                {/snippet}
              </Menu.Trigger>
              <Menu.Content width={320} align="start" label={t('git.tool.sync')}>
                {#each sync as id (id)}
                  {@const state = tools?.[id]}
                  {@const c = countOf(id)}
                  <Menu.Item
                    icon={ICONS[id]}
                    why={state?.why}
                    detail={state?.tip || undefined}
                    busy={runningOf(repo, id) !== null}
                    disabled={state === undefined || repo.busy(HOLDS[id])}
                    onselect={() => {
                      if (syncMenu) press(id, syncMenu);
                    }}
                  >
                    <span class="inline-flex items-center gap-2">
                      {t(LABELS[id])}
                      {#if c && c.n > 0}<SyncCount way={c.way} n={c.n} />{/if}
                    </span>
                  </Menu.Item>
                {/each}
              </Menu.Content>
            </Menu.Root>
          {/if}
        </span>
        <span class="flex shrink-0 items-center gap-0.5" data-git-tools="make">
          {#each shownOf(MAKE) as id (id)}{@render tool(repo, id, 'ghost')}{/each}
          {#if shownOf(MAKE).length > 0 && shownOf(HISTORY).length > 0}
            <span class="rule mx-1.5" aria-hidden="true"></span>
          {/if}
          {#each shownOf(HISTORY) as id (id)}{@render tool(repo, id, 'ghost')}{/each}
          {@render moreMenu(repo)}
        </span>
        <span class="ml-auto flex shrink-0 items-center gap-1">
          {#if !filtersFolded}
            <span class="flex shrink-0 items-center" data-git-tools="filters">
              {@render filters(repo, 'ghost')}
            </span>
          {/if}
          {@render findField(repo)}
        </span>
      </div>
    {:else if shape === 'c'}
      <!-- Tiles, in the head's middle, the groups parted by hairlines; Filters and Find at its end. -->
      <div
        role="toolbar"
        aria-label={t('git.tool.label')}
        class={cn(
          'min-w-0 flex-1 items-center gap-3',
          tier === 0 ? 'grid grid-cols-[1fr_auto_1fr]' : 'flex justify-between',
        )}
        {@attach roving}
      >
        {#if tier === 0}<span aria-hidden="true"></span>{/if}
        <span class="flex shrink-0 items-center gap-0.5">
          {#each groups as group, index (group)}
            {@const shown = shownOf(group)}
            {#if shown.length > 0}
              {#if index > 0}<span class="rule mx-2" aria-hidden="true"></span>{/if}
              <span class="flex shrink-0 items-center gap-0.5" data-git-tools={group[0]}>
                {#each shown as id (id)}{@render tool(repo, id, 'tile')}{/each}
              </span>
            {/if}
          {/each}
          {@render moreMenu(repo)}
        </span>
        <span class="flex shrink-0 items-center gap-0.5 justify-self-end">
          {#if !filtersFolded}
            <span class="flex shrink-0 items-center" data-git-tools="filters">
              {@render filters(repo, 'tile')}
            </span>
          {/if}
          <span class="flex shrink-0 items-center" data-git-tools="find">
            {@render findPart(
              repo,
              findForm,
              cn(
                'git-tile relative flex h-8 shrink-0 flex-col items-center justify-center rounded-nested text-caption leading-none text-muted over:text-fg aria-pressed:text-fg glass-ghost',
                findForm === 'icon' ? 'w-8' : 'gap-0.5 px-2',
              ),
              true,
            )}
          </span>
        </span>
      </div>
    {:else}
      <!-- A command bar: the tools icons from the head's start, then Find a wide field to its end,
           Filters docked inside its end. -->
      <div
        role="toolbar"
        aria-label={t('git.tool.label')}
        class="flex min-w-0 flex-1 items-center gap-3"
        {@attach roving}
      >
        <span class="flex shrink-0 items-center gap-0.5" data-git-tools={sync[0]}>
          {#each shownOf(sync) as id (id)}{@render tool(repo, id, 'ghost')}{/each}
        </span>
        {#if shownOf(MAKE).length > 0 || menu.length > 0}
          <span class="flex shrink-0 items-center gap-0.5" data-git-tools="make">
            {#each shownOf(MAKE) as id (id)}{@render tool(repo, id, 'ghost')}{/each}
            {#each shownOf(HISTORY) as id (id)}{@render tool(repo, id, 'ghost')}{/each}
            {@render moreMenu(repo)}
          </span>
        {/if}
        <div
          class={cn(
            'command flex h-8 flex-1 items-center rounded-nested border border-edge bg-(--field) pr-1 glass-field',
            tier === 0
              ? 'min-w-[300px]'
              : findForm === 'long'
                ? 'min-w-[240px]'
                : findForm === 'short'
                  ? 'min-w-[180px]'
                  : 'min-w-0',
          )}
          data-git-tools="find"
        >
          {@render findPart(
            repo,
            findForm,
            cn(
              'find relative flex h-full min-w-0 flex-1 items-center gap-2 text-row text-faint transition-colors over:text-muted aria-pressed:text-fg',
              'pr-2 pl-2.5',
            ),
          )}
          <span class="rule mr-1" aria-hidden="true"></span>
          {@render filters(repo, 'chip')}
        </div>
      </div>
    {/if}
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

<style>
  /* A hairline between two groups, 16 px of the head's 32. */
  .rule {
    flex: none;
    width: 1px;
    height: 16px;
    background: var(--line-strong);
  }
  /* How many kinds of condition Find filters by: a pill of the words' colour after its name. */
  .find-count {
    display: inline-grid;
    flex: none;
    place-items: center;
    min-width: 16px;
    height: 16px;
    padding: 0 5px;
    border-radius: 8px;
    background: var(--fg);
    color: var(--ground);
    font-size: var(--fs-caption);
    font-weight: 600;
    line-height: 16px;
  }
  /* Find inside a field: in a's a segment (ToolButton's rules); in d's the veil under the pointer,
     the field's corners at its start. */
  .command > :global(.find) {
    border-start-start-radius: inherit;
    border-end-start-radius: inherit;
  }
  :global([data-git-toolbar] .find) {
    transition-property: color, background-color;
    transition-duration: var(--motion-hover);
    transition-timing-function: var(--ease);
  }
  .command > :global(.find:hover) {
    background-color: var(--hover);
  }
  /* Find's count over its tile's icon, as a tool's (ToolButton). */
  .find-glyph[data-badged] > :global(svg) {
    mask-image: radial-gradient(circle at 16px 2px, transparent 9px, black 9.5px);
  }
  .find-badge {
    position: absolute;
    top: -5px;
    left: 9px;
    display: inline-grid;
    place-items: center;
    min-width: 14px;
    height: 14px;
    padding: 0 4px;
    border-radius: 7px;
    background: var(--fg);
    color: var(--ground);
    font-size: var(--fs-caption);
    font-weight: 600;
    line-height: 14px;
  }
  @media (forced-colors: active) {
    .find-badge {
      outline: 1px solid CanvasText;
    }
    .rule {
      background: CanvasText;
    }
    .find-count {
      outline: 1px solid CanvasText;
    }
  }
</style>
