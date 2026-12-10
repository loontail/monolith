<script lang="ts" module>
  import type { GroupId } from '$lib/git/refs';

  /** The group the panel showed last: it opens on it again. */
  let last: GroupId = 'local';
</script>

<script lang="ts">
  // The Filters popover's body. At its top a line that finds, without a box: its glyph over the
  // rail's icons, its words over the rail's names, and at its end the + of what the chosen group can
  // have made; one line under it from the popover's one edge to the other. Under that the groups as a
  // quiet rail at its start (each its icon, its short name and how many it holds, muted; the chosen
  // one in ink on the selected ground, flat; a group with branches in Solo or hidden their mark before
  // its count) and, apart from it by air alone, the chosen group's list. A press on a group, or the
  // rail's arrows, show it (the pointer passing over shows nothing). What is typed finds in every
  // group at once: the list shows what matches in each under its heading, the rail how many match in
  // each, the groups with none faint and none chosen; a press on a group narrows what shows to it,
  // a second press shows every group's again. While branches filter the graph, what does and Show
  // all stand at its foot under a line of their own (`RefsFocus`). It is as high as its tallest group
  // asks, at most 70 % of the window, so it never changes height as the groups change; the list
  // scrolls inside it. → or Enter go from the rail into its list, ← from the list back to the rail;
  // typing anywhere goes to the find line.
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
  import { GROUP_GAP, INSET, ROW, ROW_GAP, ROW_LABEL } from '$lib/sizes';
  import { cn } from '$lib/utils';
  import { GROUP_ICONS } from './RefRow.svelte';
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
    local: 'git.ref.local',
    remote: 'git.ref.remote',
    prs: repo.prs?.label === 'mergeRequests' ? 'git.pr.merges' : 'git.pr.pulls',
    worktrees: 'git.ref.worktrees',
    stashes: 'git.ref.stashes',
    tags: 'git.ref.tags',
  });

  /** The group the user chose. */
  let home = $state<GroupId>(last);
  /** While words are typed, the group a press narrowed what shows to; null: every group's. */
  let narrow = $state<GroupId | null>(null);
  // Cleared, the chosen group again.
  $effect(() => {
    if (!typed) untrack(() => (narrow = null));
  });
  let chosen = $derived(groups.some((g) => g.id === home) ? home : (groups[0]?.id ?? 'local'));
  /** The group the list shows; null: what is typed, in every group. */
  let shown = $derived<GroupId | null>(typed ? narrow : chosen);

  function choose(id: GroupId) {
    if (typed) narrow = narrow === id ? null : id;
    home = id;
    last = id;
  }

  /** How many a group holds, or, while the filter holds words, how many match ("401+": tags not all listed). */
  function figureOf(group: RefGroup): string | null {
    if (matched !== null) return String(heldOf(matched.get(group.id) ?? { id: group.id, rows: [] }));
    const n = heldOf(group);
    if (n === 0) return null;
    return group.id === 'tags' && repo.refs?.tagsMore ? t('git.ref.countMore', { n }) : String(n);
  }

  /** A group's branches in Solo or hidden: its own, not those of the worktrees they are checked out in. */
  const markedIn = (group: RefGroup) =>
    focusedIn(
      group.rows.filter((r) => r.kind === 'local' || r.kind === 'remote'),
      repo.focus,
    );

  // ---- Its height ----

  /**
   * The rail's and the list's rows as a menu's (as `RefsList`): 30 high and 2 apart, the words over a
   * group 22, the groups 12 apart, 8 of room above and below them.
   */
  const rowsPx = (n: number) => n * ROW + Math.max(0, n - 1) * ROW_GAP;
  /** A group's list: its rows, a heading over each remote's, the line that says not all tags show. */
  function listPx(group: RefGroup): number {
    const remotes = group.id === 'remote' ? (repo.refs?.remotes.length ?? 0) : 0;
    const note = group.id === 'tags' && repo.refs?.tagsMore ? ROW_GAP + ROW : 0;
    return (
      rowsPx(group.rows.length) +
      remotes * (ROW_LABEL + ROW_GAP) +
      Math.max(0, remotes - 1) * GROUP_GAP +
      note
    );
  }
  /**
   * As high as the tallest group asks, or the rail (six rows while the refs are read): the same
   * whatever group shows.
   */
  let bodyPx = $derived(INSET * 2 + Math.max(rowsPx(groups.length || 6), ...groups.map(listPx)));

  // ---- The rail ----

  const tabOf = (id: GroupId) => rail?.querySelector<HTMLElement>(`[data-git-refs-group="${id}"]`) ?? null;

  function onrailkey(event: KeyboardEvent) {
    const ids = groups.map((g) => g.id);
    const at = ids.indexOf(shown ?? home);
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
    if (typed) narrow = id;
    home = id;
    last = id;
    tabOf(id)?.focus();
  }

  function onfieldkey(event: KeyboardEvent & { currentTarget: HTMLInputElement }) {
    refs?.fieldKey(event);
  }
</script>

<!-- At most 70 % of the window's height, and what the window leaves under its button, less the
     popover's padding and border. -->
<div
  class="flex max-h-[min(calc(70vh-2*(var(--space-inset)+1px)),calc(var(--bits-popover-content-available-height)-2*(var(--space-inset)+1px)))] min-h-0 flex-col"
  data-git-refs-panel
>
  <!-- The find line: through the popover's padding to a pixel from its edges, as a menu's line,
       inside the glass's rim, 40 high, its glyph where the rows' icons stand under it, its + 6 from
       the line's end and 7 from its top; the line under it its foot. -->
  <div
    class="-mx-[calc(var(--space-inset)-1px)] -mt-[calc(var(--space-inset)-1px)] flex h-10 shrink-0 items-center border-b border-line pr-1.5 glass:border-rim"
    data-git-refs-head
  >
    <SearchField
      bind:ref={field}
      bind:value={filter}
      placeholder={t('git.ref.filter')}
      size="line"
      class="min-w-0 flex-1"
      onkeydown={onfieldkey}
    />
    <RefsCreate {projectId} {repo} group={chosen} />
  </div>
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
    <!-- The rail and the list, as high as the tallest group asks, 10 apart: no line between them. -->
    <div
      class={cn('flex min-h-0 shrink gap-2.5', !repo.focus && '-mb-inset')}
      style:height="{bodyPx}px"
      data-git-refs-body
    >
      <div
        bind:this={rail}
        role="tablist"
        aria-label={t('git.ref.groups')}
        aria-orientation="vertical"
        tabindex="-1"
        class="flex w-rail shrink-0 flex-col gap-rows overflow-y-auto py-inset"
        onkeydown={onrailkey}
        data-git-refs-groups
      >
        {#each groups as group (group.id)}
          {@const Icon = GROUP_ICONS[group.id]}
          {@const on = group.id === shown}
          {@const marked = markedIn(group)}
          {@const none = matched !== null && !matched.has(group.id)}
          {@const figure = figureOf(group)}
          <Pressable
            role="tab"
            id="{uid}-{group.id}"
            aria-selected={on}
            aria-controls="{uid}-list"
            tabindex={group.id === (shown ?? chosen) ? 0 : -1}
            class={cn(
              'flex min-h-row min-w-0 shrink-0 items-center gap-icon rounded-sm ps-row-x pe-row-end text-left text-base',
              'row-press',
              on ? 'bg-selected font-medium text-fg' : 'text-muted hover:bg-hover hover:text-fg',
              none && !on && 'disabled-ink',
            )}
            {...pressPick(() => choose(group.id))}
            data-git-refs-row
            data-git-refs-group={group.id}
          >
            <Icon size={16} class={cn('shrink-0', !on && !none && 'text-faint')} />
            <CutText text={t(labels[group.id])} tip class="flex-1" />
            {#if marked > 0 && repo.focus}
              {@const words = t(repo.focus.mode === 'solo' ? 'git.ref.soloIn' : 'git.ref.hiddenIn', {
                n: marked,
              })}
              <span
                role="img"
                aria-label={words}
                data-tip={words}
                class={cn('shrink-0', repo.focus.mode === 'solo' ? 'text-fg' : 'text-muted')}
                data-git-refs-marked={repo.focus.mode}
              >
                {#if repo.focus.mode === 'solo'}<Focus size={12} />{:else}<EyeOff size={12} />{/if}
              </span>
            {/if}
            {#if group.rows[0]?.kind === 'prsLoading'}
              <!-- The requests are on their way: the spinner where their count comes. -->
              <Spinner size={12} class="shrink-0" />
            {:else if figure !== null}
              <span class="shrink-0 text-caption font-normal text-muted tabular-nums" data-row-count>
                {figure}
              </span>
            {/if}
          </Pressable>
        {/each}
      </div>
      <div
        id="{uid}-list"
        role="tabpanel"
        aria-labelledby={shown === null ? undefined : `${uid}-${shown}`}
        aria-label={shown === null ? t('git.ref.list') : undefined}
        class="flex min-h-0 min-w-0 flex-1 flex-col"
        data-git-refs-side={shown ?? 'all'}
      >
        <RefsList
          bind:this={refs}
          bind:filter
          bind:listbox
          {projectId}
          {repo}
          only={shown ?? undefined}
          {field}
          {ondone}
          onback={() => tabOf(shown ?? chosen)?.focus()}
        />
      </div>
    </div>
  {/if}
  {#if repo.focus}
    <div
      class="-mx-[calc(var(--space-inset)-1px)] h-px shrink-0 bg-line glass:bg-rim"
      aria-hidden="true"
    ></div>
    <RefsFocus {repo} />
  {/if}
</div>
