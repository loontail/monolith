<script lang="ts">
  // Commit details, the Git tab's pane in the right panel: a commit, several or a stash, as the graph
  // and the refs select them, under a head of its own that says which ("Commit", "Stash", "3
  // commits") and ends in what can be done with it: a stash's Apply and Pop, and More actions (⋯), the
  // menu the graph's row has on a right click (a commit's hash to copy is in its facts). The
  // uncommitted changes are the Changes panel's: while they are selected it draws nothing. What it
  // showed stays for a moment while a commit, a stash or the files of several picked are read, then
  // gives way to a spinner, and they take its place, from the top (Steady); before anything showed,
  // or once it gave way, its head says what comes. Its head shows a line at its foot while what is
  // under it is scrolled (`scrollEdge`).
  import { Bar, Button, Held, IconButton, Menu, Steady } from '$lib/components/ui';
  import { ArchiveRestore, Ellipsis, Pop } from '$lib/components/ui/icons';
  import { selectionKey } from '$lib/git/pane';
  import { stashKey } from '$lib/git/refs';
  import type { RepoState, Selection } from '$lib/git/repo.svelte';
  import { unfinishedWhy } from '$lib/git/words';
  import { i18n } from '$lib/i18n/index.svelte';
  import CommitDetails from './CommitDetails.svelte';
  import CommitMenu from './CommitMenu.svelte';
  import CommitsMenu from './CommitsMenu.svelte';
  import CommitsSummary, { readSeveral, severalRead } from './CommitsSummary.svelte';
  import RefMenu from './RefMenu.svelte';
  import StashDetails from './StashDetails.svelte';

  let { projectId, repo }: { projectId: string; repo: RepoState } = $props();
  const t = i18n.t;

  /** A commit, several or a stash: what the pane shows of a selection. */
  type Picked = Exclude<Selection, { kind: 'work' }>;
  /** What is selected, unless it is the uncommitted changes. */
  let asked = $derived<Picked | null>(repo.selection.kind === 'work' ? null : repo.selection);
  /**
   * What the pane shows: the selection, once what it shows of it was read; nothing at once while the
   * uncommitted changes are selected, so a commit picked after them does not bring back an older one.
   */
  const shown = new Held<{ repo: RepoState; selection: Picked | null }>(() => {
    const selection = asked;
    if (selection === null) return { repo, selection };
    if (selection.kind === 'commits') return severalRead(repo, selection.ids) ? { repo, selection } : null;
    const id = selection.kind === 'commit' ? selection.id : selection.oid;
    // A stash that is gone says so at once.
    if (selection.kind === 'stash' && !repo.refs?.stashes.some((s) => s.oid === id))
      return { repo, selection };
    const read = repo.commitOf(id);
    return read?.view || read?.error ? { repo, selection } : null;
  });
  $effect(() => {
    const { selection } = repo;
    if (selection.kind === 'commit') repo.readCommit(selection.id);
    else if (selection.kind === 'stash') repo.readCommit(selection.oid);
    else if (selection.kind === 'commits') readSeveral(repo, selection.ids);
  });

  /** What showed gave way to the wait for what is on its way. */
  let away = $state(false);
  /**
   * What the head is of: what shows, else what is on its way. What shows is read over the changes
   * too, though nothing is drawn of it then, so that it is nothing after them.
   */
  let selection = $derived.by(() => {
    const held = shown.value?.selection;
    return asked === null ? null : away ? asked : (held ?? asked);
  });
  /** The selection whose details are drawn, for whoever waits for them (Enter in the graph). */
  let drawn = $derived.by(() => {
    const held = shown.value?.selection;
    return asked === null || !held ? '' : selectionKey(held);
  });
  let title = $derived.by(() => {
    switch (selection?.kind) {
      case 'commit':
        return t('git.details.title');
      case 'stash':
        return t('git.stash.title');
      case 'commits':
        return t('git.several.title', { n: selection.ids.length });
      default:
        return '';
    }
  });
  /** The stash shown, while the checkout has it. */
  let stash = $derived.by(() => {
    if (selection?.kind !== 'stash') return null;
    const oid = selection.oid;
    return repo.refs?.stashes.find((s) => s.oid === oid) ?? null;
  });
  /** A stash is brought back with nothing unfinished; while Git writes the index it waits. */
  let stashWhy = $derived(repo.detail?.op ? unfinishedWhy(repo.detail.op) : undefined);
  let stashBusy = $derived(repo.busy('index'));
  let more = $state(false);
  /** A stash that is gone has nothing to do. */
  let menu = $derived(selection !== null && (selection.kind !== 'stash' || stash !== null));
  /** The box of a worded tool of the graph's head; under glass the border's pixel is padding. */
  const WORDED = 'gap-1.5 pr-[9px] pl-[7px] glass:pr-2.5 glass:pl-2';
</script>

{#snippet applyIcon()}<ArchiveRestore size={16} class="shrink-0" />{/snippet}
{#snippet popIcon()}<Pop size={16} class="shrink-0" />{/snippet}

<!-- The panel's view, under no head of the panel's: its own head says what it shows. -->
<div
  class="relative flex min-h-0 flex-1 flex-col"
  data-measure="git-commits"
  data-git-column
  data-git-shows={drawn}
  data-pane
>
  {#if selection !== null}
    <!-- Over what it shows, each a scroller that keeps its height free at its top (a glass head). Its
         content ends 16 px in; More actions, an icon, in its corner (`ends`): 6 from its end and top,
         32 high and the island's 14 less 6 round, as the buttons before it. -->
    <Bar inset="panel" ends over {title} data-measure="panel-header" data-git-column-head>
      <span class="min-w-0 flex-1"></span>
      {#if stash}
        {@const oid = stash.oid}
        <!-- As the graph's head names its tools: a ghost Apply and the filled Pop, 32 high and 8 round,
             each its 16 px icon 8 px in, its words 10 from its end, 6 between. -->
        <Button
          variant="ghost"
          size="head"
          corner="nested"
          leading={applyIcon}
          why={stashWhy}
          disabled={stashBusy}
          class={WORDED}
          onclick={() => void repo.act({ op: 'stashApply', oid })}
          data-git-stash-act="apply"
        >
          {t('git.stash.apply')}
        </Button>
        <Button
          variant="primary"
          size="head"
          corner="nested"
          leading={popIcon}
          why={stashWhy}
          disabled={stashBusy}
          class={WORDED}
          onclick={() => void repo.act({ op: 'stashPop', oid })}
          data-git-stash-act="pop"
        >
          {t('git.stash.pop')}
        </Button>
      {/if}
      {#if menu}
        <!-- The same menu as the graph's row has on a right click. -->
        <Menu.Root kind="action" bind:open={more}>
          <Menu.Trigger>
            {#snippet child({ props })}
              <IconButton
                {...props}
                label={t('git.column.more')}
                icon={Ellipsis}
                size="lg"
                corner="nested"
                data-git-column-more
              />
            {/snippet}
          </Menu.Trigger>
          <Menu.Content align="end" label={t('git.column.more')}>
            {#if selection.kind === 'commit'}
              <CommitMenu {projectId} {repo} id={selection.id} />
            {:else if selection.kind === 'commits'}
              <CommitsMenu {repo} ids={selection.ids} />
            {:else if stash}
              <!-- At the stash's row of the graph: the refs' keys are not said, they are not here. -->
              <RefMenu
                {projectId}
                {repo}
                row={{ kind: 'stash', key: stashKey(stash.oid), label: stash.message, stash }}
                at={stash.oid}
              />
            {/if}
          </Menu.Content>
        </Menu.Root>
      {/if}
    </Bar>
    <Steady of={shown} bind:late={away}>
      {#snippet children({ repo: at, selection })}
        {#if selection?.kind === 'commit'}
          {#key selection.id}<CommitDetails {projectId} repo={at} id={selection.id} />{/key}
        {:else if selection?.kind === 'commits'}
          <CommitsSummary {projectId} repo={at} ids={selection.ids} />
        {:else if selection?.kind === 'stash'}
          {#key selection.oid}<StashDetails {projectId} repo={at} oid={selection.oid} />{/key}
        {/if}
      {/snippet}
    </Steady>
  {/if}
</div>
