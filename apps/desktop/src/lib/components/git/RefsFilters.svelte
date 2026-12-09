<script lang="ts">
  // The Git head's Filters: a tool that opens the refs of the checkout on screen as popovers, one in
  // another. The first, under the tool (its left edge under the tool's, or its right edge where it
  // would pass the head's end), 240 wide, holds a row for each of their groups (local and remote
  // branches, pull requests, worktrees, stashes and tags), its icon, its name, how many it holds and
  // the chevron of a next step, and, while branches are in Solo or hidden, Show all. A row opens
  // that group's list in a popover beside it (`RefsList` `only`: its filter and +, its rows with their
  // menus, Solo and Hide), as a submenu does: the pointer that rests on the row, a click, Enter or →
  // (the focus then in its filter); ← from its list or from the start of its filter, and Esc, close it
  // and give the focus back to the row. The arrows go from row to row. The tool opens it as the
  // mouse's button goes down, as a menu's trigger does (`pressOpen`), and with ArrowDown. Latched on
  // while it is open; while branches are in Solo or hidden in the graph, how many in its pill and
  // which in its tooltip. Esc, a second press or a press outside closes it; the focus goes back to the
  // tool. Where the head is at its shortest the tool is an item of its ⋯ menu (`folded`), and the
  // popover hangs from that.
  import { ErrorState, LoadingState, Popover, pressOpen } from '$lib/components/ui';
  import { Eye, ListFilter } from '$lib/components/ui/icons';
  import { NO_CONDITIONS } from '$lib/git/find';
  import { heldOf, refGroups, type GroupId } from '$lib/git/refs';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { gitUi } from '$lib/git/ui.svelte';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { capsOf } from '$lib/keys/chord';
  import { summaryOf } from './find/words';
  import RefsList, { GROUP_ICONS } from './RefsList.svelte';
  import ToolButton from './ToolButton.svelte';
  import { FILTERS_CHORD } from './toolbar';

  interface Props {
    projectId: string;
    repo: RepoState;
    /** The head has room for its name. */
    words: boolean;
    /** No room for the tool: the popover hangs from this, the head's ⋯. */
    folded?: HTMLElement | null;
  }

  let { projectId, repo, words, folded = null }: Props = $props();
  const t = i18n.t;

  let tool = $state<HTMLButtonElement | null>(null);
  let button = $derived(folded ?? tool);
  let open = $derived(gitUi.refs === repo.id);
  /** Px the first popover is wide. */
  const WIDTH = 240;
  /**
   * Which edge of the popover stands under the button's, read as it opens: its left edge, unless its
   * width would pass the head's end (Filters stands at the head's end), then its right edge.
   */
  let align = $derived.by<'start' | 'end'>(() => {
    if (!open || !button) return 'start';
    const head = button.closest<HTMLElement>('[data-git-toolbar]');
    if (!head) return 'start';
    return button.getBoundingClientRect().left + WIDTH <= head.getBoundingClientRect().right
      ? 'start'
      : 'end';
  });
  /** The branches in Solo, or hidden. */
  let focused = $derived(repo.focus?.names.length ?? 0);

  function toggle() {
    gitUi.refs = open ? null : repo.id;
  }
  const press = pressOpen(toggle, () => open);

  // ---- The groups ----

  let prs = $derived({
    list: repo.prs,
    loading: repo.prsLoading,
    connected: repo.detail?.remotes.some((r) => r.hostId !== null) ?? false,
  });
  let unborn = $derived(repo.head?.kind === 'unborn' ? repo.head.branch : null);
  let groups = $derived(repo.refs ? refGroups(repo.refs, prs, '', unborn) : []);
  let labels = $derived<Readonly<Record<GroupId, MessageKey>>>({
    local: 'git.ref.localBranches',
    remote: 'git.ref.remoteBranches',
    prs: repo.prs?.label === 'mergeRequests' ? 'git.pr.merges' : 'git.pr.pulls',
    worktrees: 'git.ref.worktrees',
    stashes: 'git.ref.stashes',
    tags: 'git.ref.tags',
  });
  /** How many a group holds, "401+" where Git lists no more tags; none for a row of how it stands. */
  function figureOf(group: (typeof groups)[number]): string | null {
    const n = heldOf(group);
    if (n === 0) return null;
    return group.id === 'tags' && repo.refs?.tagsMore ? t('git.ref.countMore', { n }) : String(n);
  }

  // ---- The list beside a row ----

  /** Px the pointer rests on a row before its list opens: a submenu's. */
  const OPEN_DELAY = 120;
  /** The group whose list shows beside its row, and that row. */
  let side = $state<GroupId | null>(null);
  let sideRow = $state<HTMLElement | null>(null);
  /** It opened from the keys or a click: its filter takes the focus. */
  let sideFocus = $state(false);
  let list = $state<HTMLElement | null>(null);
  const rowOf = (id: GroupId) => list?.querySelector<HTMLElement>(`[data-git-refs-group="${id}"]`) ?? null;
  let beside = $state<HTMLElement | null>(null);
  let pending: ReturnType<typeof setTimeout> | undefined;

  // Closed, it opens again with no list beside it.
  $effect(() => {
    if (!open) {
      clearTimeout(pending);
      side = null;
    }
  });

  /** The first popover's padding and border at its top and side, and whether it has a border. */
  let place = $derived.by(() => {
    const panel = list?.closest<HTMLElement>('[data-overlay="popover"]');
    if (!panel) return { level: 0, side: 2 };
    const style = getComputedStyle(panel);
    const edge = parseFloat(style.borderTopWidth) || 0;
    const inset = (parseFloat(style.paddingTop) || 0) + edge;
    // Under glass 4 px clear of it, their rims apart; with an edge over its edge, as a submenu.
    return { level: -inset, side: edge > 0 ? 2 : inset + 4 };
  });

  const filterOf = () => beside?.querySelector<HTMLElement>('[data-git-refs-head] input') ?? null;

  /** `id`'s list beside its row; `focus`: its filter takes the focus (a click, the keys). */
  function show(id: GroupId, focus: boolean) {
    clearTimeout(pending);
    const inside = beside?.contains(document.activeElement) ?? false;
    if (side === id) {
      if (focus) filterOf()?.focus();
      return;
    }
    sideFocus = focus;
    sideRow = rowOf(id);
    side = id;
    // The pointer took it to another group: the focus that was in the last list goes to the row.
    if (!focus && inside) sideRow?.focus();
  }

  /** The list beside closes; `back`: the focus goes to its row. */
  function hide(back: boolean) {
    clearTimeout(pending);
    const id = side;
    const inside = beside?.contains(document.activeElement) ?? false;
    side = null;
    if (id && (back || inside)) rowOf(id)?.focus();
  }

  /** The pointer rests on a row: its list opens a moment later, as a submenu's. */
  function rest(id: GroupId) {
    clearTimeout(pending);
    if (side !== id) pending = setTimeout(() => show(id, false), OPEN_DELAY);
  }

  function onkeydown(event: KeyboardEvent) {
    const all = [...(list?.querySelectorAll<HTMLElement>('[data-git-refs-row]') ?? [])];
    const at = all.indexOf(document.activeElement as HTMLElement);
    const id = (document.activeElement as HTMLElement | null)?.dataset.gitRefsGroup as GroupId | undefined;
    if ((event.key === 'ArrowRight' || event.key === 'Enter' || event.key === ' ') && id) show(id, true);
    else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) && all.length > 0) {
      const to =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? all.length - 1
            : (at + (event.key === 'ArrowDown' ? 1 : at < 0 ? 0 : -1) + all.length) % all.length;
      if (side !== null) hide(false);
      all[to]?.focus();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }
</script>

{#if !folded}
  <ToolButton
    bind:ref={tool}
    id="filters"
    icon={ListFilter}
    label={t('git.tool.filters')}
    tip={repo.focus
      ? t('git.find.filteredTip', { what: summaryOf(NO_CONDITIONS, repo.focus) })
      : t('git.tool.filtersTip')}
    keys={capsOf(FILTERS_CHORD)}
    {words}
    on={open}
    badge={focused}
    aria-haspopup="dialog"
    aria-expanded={open}
    onpointerdown={press.onpointerdown}
    onkeydown={press.onkeydown}
    onclick={press.onclick}
  />
{/if}
{#if open && button}
  <!-- The tool is no press outside it: its own click closes it. -->
  <Popover.Root
    bind:open={
      () => true,
      (on) => {
        if (!on && gitUi.refs === repo.id) gitUi.refs = null;
      }
    }
  >
    <Popover.Content
      width={WIDTH}
      anchor={button}
      keep={button}
      {align}
      label={t('git.tool.filters')}
      data-git-refs-pop
    >
      {#if repo.refs === null && !repo.refsError}
        <LoadingState />
      {:else if repo.refs === null}
        <div class="px-2 py-1.5">
          <ErrorState
            scale="row"
            text={repo.refsError?.message}
            actions={[{ label: t('git.tryAgain'), onclick: () => void repo.refresh() }]}
          />
        </div>
      {:else}
        <!-- svelte-ignore a11y_no_static_element_interactions (the arrows of the rows inside) -->
        <div bind:this={list} class="flex flex-col" {onkeydown} data-git-refs-groups>
          {#each groups as group (group.id)}
            <Popover.Action
              icon={GROUP_ICONS[group.id]}
              label={t(labels[group.id])}
              more
              count={figureOf(group) ?? undefined}
              aria-haspopup="dialog"
              aria-expanded={side === group.id}
              onpointerenter={() => rest(group.id)}
              onpointerleave={() => clearTimeout(pending)}
              onclick={() => show(group.id, true)}
              data-state={side === group.id ? 'open' : undefined}
              data-git-refs-row
              data-git-refs-group={group.id}
            />
          {/each}
          {#if repo.focus}
            <Popover.Line />
            <Popover.Action
              icon={Eye}
              label={t('git.ref.showAll')}
              onpointerenter={() => clearTimeout(pending)}
              onclick={() => {
                hide(false);
                repo.focus = null;
              }}
              data-git-refs-row
              data-git-refs-all
            />
          {/if}
        </div>
      {/if}
      {#if side && sideRow}
        {@const at = sideRow}
        {@const id = side}
        {#key id}
          <Popover.Root
            bind:open={
              () => true,
              (on) => {
                if (!on && side === id) hide(true);
              }
            }
          >
            <Popover.Content
              bind:ref={beside}
              width={320}
              anchor={at}
              keep={at}
              side="right"
              align="start"
              offset={place.side}
              alignOffset={place.level}
              initialFocus={sideFocus ? 'first' : 'none'}
              label={t(labels[id])}
              onpointerenter={() => clearTimeout(pending)}
              data-git-refs-side={id}
            >
              <RefsList
                {projectId}
                {repo}
                only={id}
                ondone={() => (gitUi.refs = null)}
                onback={() => hide(true)}
              />
            </Popover.Content>
          </Popover.Root>
        {/key}
      {/if}
    </Popover.Content>
  </Popover.Root>
{/if}
