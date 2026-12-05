<script lang="ts">
  // The Git tab's right pane, an island of its own beside the graph's (`island`), else, very
  // narrow, under the graph in its island: the uncommitted changes, a commit, several or a stash, as
  // the graph and the refs select it, under a head that says which ("Changes", "Commit", "Stash", "3
  // commits") and ends in what can be done with it: a commit's hash to copy after the title, a
  // stash's Apply and Pop, and More actions (⋯), the menu the graph's row has on a right click. What
  // it showed stays while a commit, a stash or the files of several picked are read, and they take
  // its place at once, from the top (Steady). Its head shows a line at its foot while what is under
  // it is scrolled (`scrollEdge`).
  import { Bar, Button, CopyButton, Held, IconButton, Island, Menu, Steady } from '$lib/components/ui';
  import { ArchiveRestore, Ellipsis, Pop } from '$lib/components/ui/icons';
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
  import WorkingPane from './WorkingPane.svelte';
  import WorkMenu from './WorkMenu.svelte';

  let {
    projectId,
    repo,
    island = false,
  }: {
    projectId: string;
    repo: RepoState;
    /** It is an island of its own beside the graph's (else a pane under the graph in its island). */
    island?: boolean;
  } = $props();
  const t = i18n.t;

  /** What the column shows: the selection, once what it shows of it was read. */
  const shown = new Held<{ repo: RepoState; selection: Selection }>(() => {
    const selection = repo.selection;
    if (selection.kind === 'commits') return severalRead(repo, selection.ids) ? { repo, selection } : null;
    const id = selection.kind === 'commit' ? selection.id : selection.kind === 'stash' ? selection.oid : null;
    if (id === null) return { repo, selection };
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

  let selection = $derived(shown.value?.selection ?? null);
  let title = $derived.by(() => {
    switch (selection?.kind) {
      case 'commit':
        return t('git.details.title');
      case 'stash':
        return t('git.stash.title');
      case 'commits':
        return t('git.several.title', { n: selection.ids.length });
      default:
        return t('git.files.changes');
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
  /** The changes' menu has something only while there are changes. */
  let changed = $derived(repo.groups.changes.length + repo.groups.staged.length > 0);
  let more = $state(false);
  let menu = $derived(
    selection === null || selection.kind === 'work' ? changed : selection.kind !== 'stash' || stash !== null,
  );
  /** The box of a worded tool of the graph's head; under glass the border's pixel is padding. */
  const WORDED = 'gap-1.5 pr-[9px] pl-[7px] glass:pr-2.5 glass:pl-2';
</script>

{#snippet applyIcon()}<ArchiveRestore size={16} class="shrink-0" />{/snippet}
{#snippet popIcon()}<Pop size={16} class="shrink-0" />{/snippet}

{#snippet pane()}
  <!-- Over what it shows, each a scroller that keeps its height free at its top (a glass head). Its
       content ends 16 px in; More actions, an icon, 8 (`ends`). -->
  <Bar inset="panel" ends over {title} data-measure="git-column-head" data-git-column-head>
    {#if selection?.kind === 'commit'}
      {@const id = selection.id}
      <!-- The hash to copy: the value is the button's name, what a click does its tooltip. -->
      <CopyButton text={id} label={t('git.details.copyHash')} mark chip class="shrink-0" data-git-hash>
        <span class="font-mono text-code">{id.slice(0, 7)}</span>
      </CopyButton>
    {/if}
    <span class="min-w-0 flex-1"></span>
    {#if stash}
      {@const oid = stash.oid}
      <!-- As the graph's head names its tools: a ghost Apply and the filled Pop, each its 16 px icon
           8 px in, its words 10 from its end, 6 between. -->
      <Button
        variant="ghost"
        size="strip"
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
        size="strip"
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
            <IconButton {...props} label={t('git.column.more')} icon={Ellipsis} data-git-column-more />
          {/snippet}
        </Menu.Trigger>
        <Menu.Content align="end" label={t('git.column.more')}>
          {#if selection?.kind === 'commit'}
            <CommitMenu {projectId} {repo} id={selection.id} />
          {:else if selection?.kind === 'commits'}
            <CommitsMenu {repo} ids={selection.ids} />
          {:else if stash}
            <!-- At the stash's row of the graph: the refs' keys are not said, they are not here. -->
            <RefMenu
              {projectId}
              {repo}
              row={{ kind: 'stash', key: stashKey(stash.oid), label: stash.message, stash }}
              at={stash.oid}
            />
          {:else}
            <WorkMenu {repo} />
          {/if}
        </Menu.Content>
      </Menu.Root>
    {/if}
  </Bar>
  <Steady of={shown}>
    {#snippet children({ repo: at, selection })}
      {#if selection.kind === 'commit'}
        {#key selection.id}<CommitDetails {projectId} repo={at} id={selection.id} />{/key}
      {:else if selection.kind === 'commits'}
        <CommitsSummary {projectId} repo={at} ids={selection.ids} />
      {:else if selection.kind === 'stash'}
        {#key selection.oid}<StashDetails {projectId} repo={at} oid={selection.oid} />{/key}
      {:else}
        <WorkingPane {projectId} repo={at} where="tab" />
      {/if}
    {/snippet}
  </Steady>
{/snippet}

{#if island}
  <Island class="w-(--git-column,364px) shrink-0" data-measure="git-commits" data-git-column data-pane>
    {@render pane()}
  </Island>
{:else}
  <!-- Under the graph in its island, a line between them. -->
  <div
    class="relative flex h-[45%] min-h-0 w-full shrink-0 flex-col border-t border-line"
    data-measure="git-commits"
    data-git-column
    data-pane
  >
    {@render pane()}
  </div>
{/if}
