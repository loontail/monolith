<script lang="ts">
  // A file in place of the graph (docs/design/redesign/git.md 2.7, 2.10): its header (back, name, folder,
  // Unified or Split, Blame, History) over its diff with the line strip, who wrote its lines, or the
  // commits that changed it. A file in conflict shows the conflict view with its own header. What does
  // not apply is left out: the layout of a diff that is no text, Blame and History of a submodule. A
  // narrow column shows the diff unified, without the choice, and its folder goes before its name.
  import { untrack } from 'svelte';
  import { Bar, Button, Chips, ErrorState, IconButton, LoadingState } from '$lib/components/ui';
  import { X } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { setSplit } from '$lib/git';
  import type { DiffSource, DiffWhat, HistoryRow } from '$lib/git/api';
  import { split } from '$lib/git/changes';
  import { fileTarget } from '$lib/git/open';
  import type { Centre, CentreMode, RepoState } from '$lib/git/repo.svelte';
  import { gitUi } from '$lib/git/ui.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { openFile } from '$lib/workspace/open';
  import FileHistory from './FileHistory.svelte';

  interface Props {
    projectId: string;
    repo: RepoState;
    centre: Centre;
    visible?: boolean;
    onclose: () => void;
  }

  let { projectId, repo, centre, visible = true, onclose }: Props = $props();
  const t = i18n.t;

  /** Px of the column under which two sides beside each other do not fit: the diff is unified. */
  const NARROW = 480;

  let source = $derived(centre.source);
  let mode = $derived(centre.mode);
  let place = $derived(split(source.path));
  let target = $derived(fileTarget(projectId, repo.view, source.path));
  /** Blame and History of a commit's file start at that commit. */
  let rev = $derived(source.kind === 'commit' ? source.id : source.kind === 'stash' ? source.oid : null);

  /** The column's width, px; 0 until it was laid out. */
  let width = $state(0);
  let narrow = $derived(width > 0 && width < NARROW);
  let layout = $derived<'unified' | 'split'>(!narrow && gitUi.split ? 'split' : 'unified');
  /** What the diff that was read last is; null until one was. */
  let what = $state<DiffWhat | null>(null);
  /** Only a text has two ways to be shown. */
  let layouts = $derived(!narrow && (what === null || what === 'text'));
  /** A submodule has no lines of its own, a protected file is never read. */
  let lines = $derived(what !== 'submodule' && what !== 'protected');

  /** The commit of the history whose diff shows. */
  let picked = $state.raw<{ row: HistoryRow; from: string | null } | null>(null);
  /** The row the list shows as selected when it comes back. */
  let last = $state<string | null>(null);
  $effect(() => {
    void source;
    picked = null;
    last = null;
    // A diff on screen says itself what it is: one read before for another source is the same
    // object and says it again to nobody, so only a view without its diff forgets it.
    if (untrack(() => mode) !== 'diff') what = null;
  });

  let shownSource = $derived<DiffSource>(
    mode === 'history' && picked
      ? { kind: 'commit', id: picked.row.id, path: picked.row.path, from: picked.from }
      : source,
  );

  function show(next: CentreMode): void {
    // History again: the list again, then the diff.
    if (next === 'history' && mode === 'history' && picked) {
      picked = null;
      return;
    }
    repo.open(source, next === mode ? 'diff' : next);
  }

  function edit(line: number): void {
    if (target) openFile(target, null, { mode: 'edit', line, keep: true, focus: 'editor' });
  }

  /** After a conflict was resolved: the next one, else the graph. */
  function resolved(): void {
    const next = repo.groups.conflicts.find((e) => e.path !== source.path);
    if (next) repo.open({ kind: 'conflict', path: next.path });
    else onclose();
  }

  // Each view is a chunk of its own, loaded when a file first shows in it (the start loads none). Like
  // the views themselves, a moment without a picture shows nothing. One that could not be loaded says
  // so, and Try again asks for it again.
  const conflictView = () => import('./ConflictView.svelte');
  const diffView = () => import('./DiffView.svelte');
  const blameView = () => import('./BlameView.svelte');
  let attempt = $state(0);
</script>

{#snippet viewFailed()}
  <div class="px-[18px] py-2.5" data-git-view-failed>
    <ErrorState
      scale="row"
      text={t('git.diff.viewFailed')}
      actions={[{ label: t('git.tryAgain'), onclick: () => (attempt += 1) }]}
    />
  </div>
{/snippet}

<div class="flex min-h-0 min-w-0 flex-1 flex-col" bind:clientWidth={width} data-git-file={source.path}>
  {#if source.kind === 'conflict'}
    {#key attempt}
      {#await conflictView()}
        <LoadingState scale="page" text={t('git.conflict.reading')} />
      {:then { default: ConflictView }}
        <ConflictView repoId={repo.id} path={source.path} header {visible} {onclose} onresolved={resolved} />
      {:catch}
        {@render viewFailed()}
      {/await}
    {/key}
  {:else}
    <Bar inset="file" top={false} data-measure="git-diff-head">
      <IconButton label={t('git.diff.back')} keys={['Esc']} icon={X} iconSize={16} onclick={onclose} />
      <!-- The name says which file this is: the folder gives way first. -->
      <span class="min-w-0 truncate font-semibold" data-git-file-name>{visibleText(place.name)}</span>
      {#if !narrow}
        <span class="min-w-0 shrink-[999] truncate text-muted">{visibleText(place.folder)}</span>
      {/if}
      <span class="flex-1"></span>
      {#if layouts}
        <Chips
          label={t('git.diff.layout')}
          value={mode === 'diff' ? layout : undefined}
          items={[
            { value: 'unified', label: t('git.diff.unified') },
            { value: 'split', label: t('git.diff.split') },
          ]}
          onchange={(value) => {
            setSplit(value === 'split');
            if (mode !== 'diff') repo.open(source, 'diff');
          }}
        />
      {/if}
      {#if lines}
        <Button
          variant={mode === 'blame' ? 'quiet' : 'ghost'}
          size="sm"
          pressed={mode === 'blame'}
          onclick={() => show('blame')}
          data-git-centre="blame"
        >
          {t('git.diff.blame')}
        </Button>
        <Button
          variant={mode === 'history' ? 'quiet' : 'ghost'}
          size="sm"
          pressed={mode === 'history'}
          onclick={() => show('history')}
          data-git-centre="history"
        >
          {t('git.diff.history')}
        </Button>
      {/if}
    </Bar>
    {#if mode === 'blame'}
      {#key attempt}
        {#await blameView() then { default: BlameView }}
          <BlameView repoId={repo.id} path={source.path} {rev} {target} {visible} onopen={edit} />
        {:catch}
          {@render viewFailed()}
        {/await}
      {/key}
    {:else}
      {#if mode === 'history'}
        <!-- Kept while a commit's diff shows: back again, its pages, its place and its row are there. -->
        <FileHistory
          repoId={repo.id}
          path={source.path}
          {rev}
          hidden={picked !== null}
          selected={last}
          onpick={(row, from) => {
            picked = { row, from };
            last = row.id;
          }}
        />
      {/if}
      {#if mode !== 'history' || picked}
        {#key attempt}
          {#await diffView() then { default: DiffView }}
            <DiffView
              repoId={repo.id}
              source={shownSource}
              {layout}
              tools="strip"
              {visible}
              {target}
              onopen={edit}
              onsource={(next) => repo.open(next)}
              bind:what
            />
          {:catch}
            {@render viewFailed()}
          {/await}
        {/key}
      {/if}
    {/if}
  {/if}
</div>
