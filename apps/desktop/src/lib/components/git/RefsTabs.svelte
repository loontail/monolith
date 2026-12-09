<script lang="ts" module>
  import type { GroupId } from '$lib/git/refs';

  /** The tab the popover showed last: it opens on it again. */
  let last: GroupId = 'local';
</script>

<script lang="ts">
  // The Filters popover as tabs over one list (the lab's 'c'): its filter and + at its top, under
  // them a tab for each group (its short name, how many it holds or, while the filter holds words,
  // how many match, the mark of a branch of it in Solo or hidden; the chosen one underlined on the
  // row's line, as Tabs are), then the chosen group's list; while branches filter the graph, what
  // does and Show all at its foot. As high as its tallest group asks, at most 70 % of the window, so
  // it never changes height from tab to tab. The arrows of the tabs, or ← and → in the list, go from
  // tab to tab; ↓ or Enter from a tab go into its list; typing anywhere goes to the filter. A filter
  // that leaves the chosen tab nothing shows the first one it leaves something, and gives the chosen
  // one back once it is cleared.
  import { tick, untrack } from 'svelte';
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
  import RefsList from './RefsList.svelte';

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
  let row = $state<HTMLElement | null>(null);

  let prs = $derived({
    list: repo.prs,
    loading: repo.prsLoading,
    connected: repo.detail?.remotes.some((r) => r.hostId !== null) ?? false,
  });
  let unborn = $derived(repo.head?.kind === 'unborn' ? repo.head.branch : null);
  let groups = $derived(repo.refs ? refGroups(repo.refs, prs, '', unborn) : []);
  let matched = $derived(
    repo.refs && filter.trim() !== ''
      ? new Map(refGroups(repo.refs, prs, filter, unborn).map((g) => [g.id, g]))
      : null,
  );
  /** Each tab's short name; its whole one in its tooltip. */
  let names = $derived<Readonly<Record<GroupId, [MessageKey, MessageKey]>>>({
    local: ['git.ref.local', 'git.ref.localBranches'],
    remote: ['git.ref.remote', 'git.ref.remoteBranches'],
    prs:
      repo.prs?.label === 'mergeRequests'
        ? ['git.ref.mergesShort', 'git.pr.merges']
        : ['git.ref.pullsShort', 'git.pr.pulls'],
    worktrees: ['git.ref.worktrees', 'git.ref.worktrees'],
    stashes: ['git.ref.stashes', 'git.ref.stashes'],
    tags: ['git.ref.tags', 'git.ref.tags'],
  });

  let home = $state<GroupId>(last);
  let away = $state<GroupId | null>(null);
  let shown = $derived.by<GroupId>(() => {
    const at = away ?? home;
    return groups.some((g) => g.id === at) ? at : (groups[0]?.id ?? 'local');
  });
  $effect(() => {
    const leaves = matched;
    untrack(() => {
      if (leaves === null || leaves.has(home)) away = null;
      else away = groups.find((g) => leaves.has(g.id))?.id ?? null;
    });
  });

  function choose(id: GroupId) {
    home = id;
    away = null;
    last = id;
  }

  function figureOf(group: RefGroup): string | null {
    if (matched !== null) return String(heldOf(matched.get(group.id) ?? { id: group.id, rows: [] }));
    const n = heldOf(group);
    if (n === 0) return null;
    return group.id === 'tags' && repo.refs?.tagsMore ? t('git.ref.countMore', { n }) : String(n);
  }

  /** A row of the list with the 2 px to the next; the list's room above and below its rows. */
  const ROW = 32;
  const PAD = 6;
  /** As high as the tallest group asks, three rows at least: the same from tab to tab. */
  let bodyPx = $derived(PAD * 2 - 2 + ROW * Math.max(3, ...groups.map((g) => g.rows.length)));

  const tabOf = (id: GroupId) => row?.querySelector<HTMLElement>(`[data-git-refs-group="${id}"]`) ?? null;

  /** The tab `by` from the chosen one, round. */
  function turn(by: number): GroupId | undefined {
    const ids = groups.map((g) => g.id);
    return ids[(ids.indexOf(shown) + by + ids.length) % ids.length];
  }

  function ontabkey(event: KeyboardEvent) {
    const ids = groups.map((g) => g.id);
    let id: GroupId | undefined;
    if (event.key === 'ArrowRight') id = turn(1);
    else if (event.key === 'ArrowLeft') id = turn(-1);
    else if (event.key === 'Home') id = ids[0];
    else if (event.key === 'End') id = ids.at(-1);
    else if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      refs?.enter();
      return;
    } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      field?.focus();
      return;
    } else return;
    event.preventDefault();
    if (id === undefined) return;
    choose(id);
    tabOf(id)?.focus();
  }

  /** ← and → in the list: the tab before or after, the focus staying in the list. */
  async function fromList(by: -1 | 1) {
    const id = turn(by);
    if (id === undefined) return;
    choose(id);
    await tick();
    tabOf(id)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
</script>

<div
  class="flex max-h-[min(calc(70vh-14px),calc(var(--bits-popover-content-available-height)-14px))] min-h-0 flex-col"
  data-git-refs-tabbed
>
  <div class="flex shrink-0 items-center gap-1.5" data-git-refs-head>
    <SearchField
      bind:ref={field}
      bind:value={filter}
      placeholder={t('git.ref.filterNames')}
      size="pop"
      class="min-w-0 flex-1"
      onkeydown={(event) => refs?.fieldKey(event)}
    />
    <RefsCreate {projectId} {repo} />
  </div>
  {#if repo.refs === null && !repo.refsError}
    <div class="relative mt-1.5" style:height="{bodyPx}px"><LoadingState /></div>
  {:else if repo.refs === null}
    <div class="px-2 py-3">
      <ErrorState
        scale="row"
        text={repo.refsError?.message}
        actions={[{ label: t('git.tryAgain'), onclick: () => void repo.refresh() }]}
      />
    </div>
  {:else}
    <!-- The tabs on a line from the panel's one edge to the other, the chosen one's mark lying on it;
         the first tab's words over the rows' words. -->
    <div
      bind:this={row}
      role="tablist"
      aria-label={t('git.ref.groups')}
      tabindex="-1"
      class="-mx-1.5 mt-1 flex shrink-0 border-b border-line px-[7px] glass:-mx-1 glass:border-rim glass:px-[5px]"
      onkeydown={ontabkey}
      data-git-refs-groups
    >
      {#each groups as group (group.id)}
        {@const chosen = group.id === shown}
        {@const marked = focusedIn(group.rows, repo.focus)}
        {@const none = matched !== null && !matched.has(group.id)}
        {@const figure = figureOf(group)}
        {@const [short, whole] = names[group.id]}
        <Pressable
          role="tab"
          id="{uid}-{group.id}"
          aria-selected={chosen}
          aria-controls="{uid}-list"
          tabindex={chosen ? 0 : -1}
          inset
          class={cn(
            'relative flex h-9 min-w-0 shrink items-center gap-1 rounded-xs px-[7px] text-label whitespace-nowrap',
            'after:absolute after:inset-x-[7px] after:-bottom-px after:rounded-xs',
            chosen
              ? 'text-fg after:border-b-2 after:border-fg'
              : none
                ? 'text-faint over:text-muted'
                : 'text-muted over:text-fg',
          )}
          data-tip={short === whole ? undefined : t(whole)}
          {...pressPick(() => choose(group.id))}
          data-git-refs-row
          data-git-refs-group={group.id}
        >
          <CutText text={t(short)} class="min-w-0 font-medium" />
          {#if marked > 0 && repo.focus}
            {@const words = t(repo.focus.mode === 'solo' ? 'git.ref.soloIn' : 'git.ref.hiddenIn', {
              n: marked,
            })}
            <span
              role="img"
              aria-label={words}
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
            <span class="shrink-0 text-muted tabular-nums" data-row-count>{figure}</span>
          {/if}
        </Pressable>
      {/each}
    </div>
    <div
      id="{uid}-list"
      role="tabpanel"
      aria-labelledby="{uid}-{shown}"
      class={cn('flex min-h-0 shrink flex-col pt-1.5', !repo.focus && '-mb-1.5 glass:-mb-1')}
      style:height="{bodyPx}px"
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
        onturn={fromList}
      />
    </div>
  {/if}
  {#if repo.focus}
    <div class="-mx-1.5 h-px shrink-0 bg-line glass:-mx-[3px] glass:bg-rim" aria-hidden="true"></div>
    <RefsFocus {repo} class="-mb-0.5 mt-1" />
  {/if}
</div>
