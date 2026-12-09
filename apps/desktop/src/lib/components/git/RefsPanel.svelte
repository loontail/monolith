<script lang="ts" module>
  import type { GroupId } from '$lib/git/refs';

  /** The group the panel showed last: it opens on it again. */
  let last: GroupId = 'local';
</script>

<script lang="ts">
  // The Filters popover as one panel (the lab's 'a'): its filter and + across its top, then the
  // groups as a rail at its start (each its icon, its name, the mark of a branch of it in Solo or
  // hidden, how many it holds; while the filter holds words, how many match, those with none
  // quieter) and the chosen group's list beside them; while branches filter the graph, what does and
  // Show all at its foot. It is as high as its tallest group asks, at most 70 % of the window, so it
  // never changes height as the groups change; the list scrolls inside it. The pointer resting on a
  // group a moment, a press, or the arrows of the rail show it; → or Enter go into its list, ← from
  // the list back to the rail; typing anywhere goes to the filter. A filter that leaves the chosen
  // group nothing shows the first group it leaves something, and gives the chosen one back once it
  // is cleared.
  import { untrack } from 'svelte';
  import {
    CutText,
    ErrorState,
    LoadingState,
    pressPick,
    Pressable,
    SearchField,
    Spinner,
  } from '$lib/components/ui';
  import { EyeOff, Focus } from '$lib/components/ui/icons';
  import { heldOf, refGroups, type RefGroup } from '$lib/git/refs';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { focusedIn } from '$lib/git/solo';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import RefsCreate from './RefsCreate.svelte';
  import RefsFocus from './RefsFocus.svelte';
  import RefsList, { GROUP_ICONS } from './RefsList.svelte';

  interface Props {
    projectId: string;
    repo: RepoState;
    /** What a row was for goes on elsewhere: the popover closes. */
    ondone: () => void;
  }

  let { projectId, repo, ondone }: Props = $props();
  const t = i18n.t;
  const uid = $props.id();

  let filter = $state('');
  let field = $state<HTMLInputElement | null>(null);
  let listbox = $state<HTMLElement | null>(null);
  let refs = $state<ReturnType<typeof RefsList> | null>(null);
  let rail = $state<HTMLElement | null>(null);

  let prs = $derived({
    list: repo.prs,
    loading: repo.prsLoading,
    connected: repo.detail?.remotes.some((r) => r.hostId !== null) ?? false,
  });
  let unborn = $derived(repo.head?.kind === 'unborn' ? repo.head.branch : null);
  /** Every group, whatever is typed: the rail keeps its rows. */
  let groups = $derived(repo.refs ? refGroups(repo.refs, prs, '', unborn) : []);
  let typed = $derived(filter.trim() !== '');
  /** What the filter leaves of each group. */
  let matched = $derived(
    repo.refs && typed ? new Map(refGroups(repo.refs, prs, filter, unborn).map((g) => [g.id, g])) : null,
  );
  let labels = $derived<Readonly<Record<GroupId, MessageKey>>>({
    local: 'git.ref.localBranches',
    remote: 'git.ref.remoteBranches',
    prs: repo.prs?.label === 'mergeRequests' ? 'git.pr.merges' : 'git.pr.pulls',
    worktrees: 'git.ref.worktrees',
    stashes: 'git.ref.stashes',
    tags: 'git.ref.tags',
  });

  /** The group the user chose, and where a filter took the list from it. */
  let home = $state<GroupId>(last);
  let away = $state<GroupId | null>(null);
  let shown = $derived.by<GroupId>(() => {
    const at = away ?? home;
    return groups.some((g) => g.id === at) ? at : (groups[0]?.id ?? 'local');
  });
  // What is typed leaves the chosen group nothing: the first group it leaves something.
  $effect(() => {
    const leaves = matched;
    untrack(() => {
      if (leaves === null || leaves.has(home)) away = null;
      else away = groups.find((g) => leaves.has(g.id))?.id ?? null;
    });
  });

  function choose(id: GroupId) {
    clearTimeout(resting);
    home = id;
    away = null;
    last = id;
  }

  /** How many a group holds, or, while the filter holds words, how many match ("401+": tags not all listed). */
  function figureOf(group: RefGroup): string | null {
    if (matched !== null) return String(heldOf(matched.get(group.id) ?? { id: group.id, rows: [] }));
    const n = heldOf(group);
    if (n === 0) return null;
    return group.id === 'tags' && repo.refs?.tagsMore ? t('git.ref.countMore', { n }) : String(n);
  }

  // ---- Its height ----

  /** A row of the list, with the 2 px to the next; a rail's row is as high. */
  const ROW = 32;
  /** The rail's and the list's room above and below their rows. */
  const PAD = 6;
  /**
   * As high as the tallest group asks, or the rail (six rows while the refs are read): the same
   * whatever group shows.
   */
  let bodyPx = $derived(
    PAD * 2 - 2 + ROW * Math.max(groups.length || 6, ...groups.map((g) => g.rows.length)),
  );

  // ---- The rail ----

  /** Px the pointer rests on a group before it shows: a quick pass over the rail shows none. */
  const REST = 90;
  let resting: ReturnType<typeof setTimeout> | undefined;
  function rest(id: GroupId) {
    clearTimeout(resting);
    if (id !== shown) resting = setTimeout(() => choose(id), REST);
  }
  $effect(() => () => clearTimeout(resting));

  const tabOf = (id: GroupId) => rail?.querySelector<HTMLElement>(`[data-git-refs-group="${id}"]`) ?? null;

  function onrailkey(event: KeyboardEvent) {
    const ids = groups.map((g) => g.id);
    const at = ids.indexOf(shown);
    let to: number;
    if (event.key === 'ArrowDown') to = (at + 1) % ids.length;
    else if (event.key === 'ArrowUp') to = (at - 1 + ids.length) % ids.length;
    else if (event.key === 'Home') to = 0;
    else if (event.key === 'End') to = ids.length - 1;
    else if (event.key === 'ArrowRight' || event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      refs?.enter();
      return;
    } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      // Typing goes to the filter, the character too.
      field?.focus();
      return;
    } else return;
    event.preventDefault();
    const id = ids[to];
    if (id === undefined) return;
    choose(id);
    tabOf(id)?.focus();
  }

  function onfieldkey(event: KeyboardEvent & { currentTarget: HTMLInputElement }) {
    refs?.fieldKey(event);
  }
</script>

<!-- At most 70 % of the window's height, and what the window leaves under its button. -->
<div
  class="flex max-h-[min(calc(70vh-14px),calc(var(--bits-popover-content-available-height)-14px))] min-h-0 flex-col"
  data-git-refs-panel
>
  <div class="mb-1.5 flex shrink-0 items-center gap-1.5" data-git-refs-head>
    <SearchField
      bind:ref={field}
      bind:value={filter}
      placeholder={t('git.ref.filterNames')}
      size="pop"
      class="min-w-0 flex-1"
      onkeydown={onfieldkey}
    />
    <RefsCreate {projectId} {repo} />
  </div>
  {@render line()}
  {#if repo.refs === null && !repo.refsError}
    <div class="relative" style:height="{bodyPx}px"><LoadingState /></div>
  {:else if repo.refs === null}
    <div class="px-2 py-3">
      <ErrorState
        scale="row"
        text={repo.refsError?.message}
        actions={[{ label: t('git.tryAgain'), onclick: () => void repo.refresh() }]}
      />
    </div>
  {:else}
    <!-- The rail and the list, as high as the tallest group asks; the line between them runs from the
         line over them to the foot's, or the panel's edge. -->
    <div
      class={cn('flex min-h-0 shrink', !repo.focus && '-mb-1.5 glass:-mb-1')}
      style:height="{bodyPx}px"
      data-git-refs-body
    >
      <div
        bind:this={rail}
        role="tablist"
        aria-label={t('git.ref.groups')}
        aria-orientation="vertical"
        tabindex="-1"
        class="flex w-[192px] shrink-0 flex-col gap-0.5 overflow-y-auto py-1.5 pr-1.5"
        onkeydown={onrailkey}
        data-git-refs-groups
      >
        {#each groups as group (group.id)}
          {@const Icon = GROUP_ICONS[group.id]}
          {@const chosen = group.id === shown}
          {@const marked = focusedIn(group.rows, repo.focus)}
          {@const none = matched !== null && !matched.has(group.id)}
          {@const figure = figureOf(group)}
          <Pressable
            role="tab"
            id="{uid}-{group.id}"
            aria-selected={chosen}
            aria-controls="{uid}-list"
            tabindex={chosen ? 0 : -1}
            class={cn(
              'flex h-[30px] min-w-0 shrink-0 items-center gap-2.5 rounded-sm px-2 text-left text-base row-press',
              chosen ? 'row-chosen text-fg' : 'row-hover',
              !chosen && (none ? 'text-muted' : 'text-fg'),
            )}
            onpointerenter={() => rest(group.id)}
            onpointerleave={() => clearTimeout(resting)}
            {...pressPick(() => choose(group.id))}
            data-git-refs-row
            data-git-refs-group={group.id}
          >
            <Icon size={16} class={cn('shrink-0', chosen ? 'text-fg' : 'text-muted')} />
            <CutText text={t(labels[group.id])} tip class="flex-1" />
            {#if marked > 0 && repo.focus}
              {@const words = t(repo.focus.mode === 'solo' ? 'git.ref.soloIn' : 'git.ref.hiddenIn', {
                n: marked,
              })}
              <span
                role="img"
                aria-label={words}
                data-tip={words}
                class={cn('shrink-0', repo.focus.mode === 'solo' ? 'text-accent-text' : 'text-muted')}
                data-git-refs-marked={repo.focus.mode}
              >
                {#if repo.focus.mode === 'solo'}<Focus size={12} />{:else}<EyeOff size={12} />{/if}
              </span>
            {/if}
            {#if group.rows[0]?.kind === 'prsLoading'}
              <!-- The requests are on their way: the spinner where their count comes. -->
              <Spinner size={12} class="shrink-0" />
            {:else if figure !== null}
              <span class="shrink-0 text-label text-muted tabular-nums" data-row-count>{figure}</span>
            {/if}
          </Pressable>
        {/each}
      </div>
      <div class="w-px shrink-0 bg-line glass:bg-rim" aria-hidden="true"></div>
      <div
        id="{uid}-list"
        role="tabpanel"
        aria-labelledby="{uid}-{shown}"
        class="flex min-h-0 min-w-0 flex-1 flex-col pt-1.5 pl-1.5"
        data-git-refs-side={shown}
      >
        <RefsList
          bind:this={refs}
          bind:filter
          bind:listbox
          {projectId}
          {repo}
          only={shown}
          head={false}
          typeInto={field}
          {ondone}
          onback={() => tabOf(shown)?.focus()}
        />
      </div>
    </div>
  {/if}
  {#if repo.focus}
    {@render line()}
    <RefsFocus {repo} class="-mb-0.5 mt-1" />
  {/if}
</div>

<!-- A line from the panel's one edge to the other, as a menu's, touching what stands above and under
     it: the line between the rail and the list runs from one to the next. -->
{#snippet line()}
  <div class="-mx-1.5 h-px shrink-0 bg-line glass:-mx-[3px] glass:bg-rim" aria-hidden="true"></div>
{/snippet}
