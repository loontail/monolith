<script lang="ts">
  // A file in place of the graph: its header (name, folder, Unified or Split while a diff shows, the
  // pills Preview, Edit, Blame and History, and Close at the end) over its diff with the line strip, or
  // the commits that changed it. Preview, Edit, Blame and History open the file in a tab of its own
  // (Blame is its editor with who wrote each line), and the Git tab stays as it was. A file the work
  // tree does not have shows its History here; a commit of it opens in the graph. A file in conflict
  // shows the merge tool with its own header. What does not apply is left out: the layout of a diff
  // that is no text, the file's tabs where there is no file, Blame and History of a submodule. Its
  // folders show themselves in the Files panel, as the file tab's do, and give way before the name as
  // far as the room asks, the first ones first (FileCrumbs). A narrower column shows the diff unified,
  // without the choice, and keeps Edit beside a menu of the rest. Another file asked for: the file
  // that shows, its header with it, stays for a moment; past it the header names the other over the
  // diff's spinner (DiffView's), until the other's diff is read and shows.
  import { untrack } from 'svelte';
  import {
    Bar,
    ChipButton,
    ChipToggle,
    CutText,
    ErrorState,
    IconButton,
    Latest,
    LoadingState,
    Menu,
    Segmented,
  } from '@monolith/design-system';
  import { Ellipsis, X } from '@monolith/design-system/icons';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { setSplit } from '$lib/git';
  import type { DiffSource, DiffWhat } from '$lib/git/api';
  import { AHEAD_MS, blameState, blames, whenIdle } from '$lib/git/blames.svelte';
  import { split } from '$lib/git/changes';
  import { fileTarget, notInWorkTree, openCommit } from '$lib/git/open';
  import type { Centre, RepoState } from '$lib/git/repo.svelte';
  import { gitUi } from '$lib/git/ui.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { RootInfo } from '$lib/ipc/bindings';
  import { targetId, type FileMode } from '$lib/layout/strip';
  import { crumbsOf, folderOf } from '$lib/workspace/fileFacts';
  import { filesPanel } from '$lib/workspace/filesPanel.svelte';
  import { isText, modesOf } from '$lib/workspace/modes';
  import { openFile } from '$lib/workspace/open';
  import { rootOf } from '$lib/workspace/roots';
  import { loadBlameCode } from '../file/blameCode';
  import FileCrumbs from '../file/FileCrumbs.svelte';
  import FileHistory from './FileHistory.svelte';

  interface Props {
    projectId: string;
    repo: RepoState;
    centre: Centre;
    visible?: boolean;
    onclose: () => void;
    /** What it shows of the file was read: its diff, history or merge tool, or why there is none. */
    onshown?: () => void;
  }

  let { projectId, repo, centre, visible = true, onclose, onshown }: Props = $props();
  const t = i18n.t;

  /** The source whose diff shows, until the asked one's is read (DiffView's). */
  let shows = $state.raw<DiffSource | null>(null);

  /**
   * Px of the column under which two sides beside each other do not fit (the diff is unified), and
   * the pills but Edit go into a menu.
   */
  const NARROW = 480;

  let mode = $derived(centre.mode);
  /** The file the header and the pills are of: the one whose diff shows, else the one asked for. */
  let source = $derived(
    mode !== 'history' && shows !== null && centre.source.kind !== 'conflict' ? shows : centre.source,
  );
  $effect(() => {
    // Without a diff on screen nothing of one shows.
    if (mode === 'history' || centre.source.kind === 'conflict') shows = null;
  });
  let place = $derived(split(source.path));
  let target = $derived(fileTarget(projectId, repo.view, source.path));
  /** History of a commit's file starts at that commit; of a run's, at its newest. */
  let rev = $derived(
    source.kind === 'commit' || source.kind === 'range'
      ? source.id
      : source.kind === 'stash'
        ? source.oid
        : null,
  );

  /** The column's width, px; 0 until it was laid out. */
  let width = $state(0);
  let narrow = $derived(width > 0 && width < NARROW);
  let layout = $derived<'unified' | 'split'>(!narrow && gitUi.split ? 'split' : 'unified');
  /** What the diff that was read last is; null until one was. */
  let what = $state<DiffWhat | null>(null);
  /** A submodule has no lines of its own, a protected file is never read. */
  let lines = $derived(what !== 'submodule' && what !== 'protected');

  $effect(() => {
    void source;
    // A diff on screen says itself what it is: one read before for another source is the same
    // object and says it again to nobody, so only a view without its diff forgets it.
    if (untrack(() => mode) !== 'diff') what = null;
  });

  /** The diff of the file shows, not the commits that changed it. */
  let diffShows = $derived(mode !== 'history');
  /** Only a text has two ways to be shown. */
  let layouts = $derived(diffShows && !narrow && (what === null || what === 'text'));

  /** The tab id of the file, a string to stay the same while the checkout is read again. */
  let targetKey = $derived(target ? targetId('file', target) : null);
  /** The tab id of a commit's or a stash's file found not in the work tree (deleted then, or since). */
  let missing = $state<string | null>(null);
  $effect(() => {
    const key = targetKey;
    const at = untrack(() => target);
    if (!key || !at || (source.kind !== 'commit' && source.kind !== 'range' && source.kind !== 'stash'))
      return;
    let live = true;
    void notInWorkTree([at]).then((gone) => {
      if (live && gone.has(key)) missing = key;
    });
    return () => {
      live = false;
    };
  });

  /** The file is in the work tree, where its tabs show it: not deleted, nor a submodule. */
  let present = $derived(
    target !== null &&
      lines &&
      missing !== targetKey &&
      !repo.files.some((e) => e.path === source.path && e.letter === 'D'),
  );
  /** Its text is edited, and told who wrote it. */
  let textual = $derived(present && what !== 'binary' && isText(place.name, null));
  let previewed = $derived(present && modesOf(place.name, null).includes('preview'));
  /** The menu of a narrow column is open. */
  let more = $state(false);

  // Blame opens the file's tab at once: while the file shows here, the blame of it as it is now is
  // read ahead when the page is idle, and Blame's code is loaded.
  $effect(() => {
    if (!visible || !textual) return;
    const state = blameState(repo, source.path);
    const read = state === null ? () => {} : blames.ahead(repo, source.path, state);
    const code = whenIdle(loadBlameCode, AHEAD_MS);
    return () => {
      read();
      code();
    };
  });

  /**
   * The root of the file's tab: its folders are named as that tab's header names them. Asked once
   * for the folder it is: another file of it keeps the names it has.
   */
  const rooted = new Latest<RootInfo | null>();
  let base = $derived(target?.base ?? null);
  $effect(() => {
    const at = untrack(() => target);
    if (base !== null && at && untrack(() => rooted.asked) !== base) void rooted.load(base, () => rootOf(at));
  });
  let root = $derived(rooted.key === base ? (rooted.value ?? null) : null);
  /** The folders, each a step of the Files panel's tree; the repository's where the file has no tab. */
  let folder = $derived(target ? folderOf(target, root) : place.folder);
  let crumbs = $derived(target ? crumbsOf(target, root) : []);

  /** The folder in the Files panel: the panel opens on its tree, which opens it and shows it. */
  function reveal(path: string): void {
    if (target) filesPanel.showFolder(target.base, path);
  }

  /** The History of a file the work tree does not have, here; again, and the diff is back. */
  function history(): void {
    repo.open(source, mode === 'history' ? 'diff' : 'history');
  }

  /** The file in a tab of its own, in what was picked (Edit there is without Blame's lines). */
  function tab(next: FileMode): void {
    if (target)
      openFile(target, null, {
        mode: next,
        focus: next === 'preview' ? 'none' : 'editor',
        exact: true,
      });
  }

  function edit(line: number): void {
    if (target) openFile(target, null, { mode: 'edit', line, focus: 'editor' });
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
  const conflictView = () => import('./merge/MergeTool.svelte').catch(broke);
  const diffView = () => import('./DiffView.svelte').catch(broke);
  let attempt = $state(0);
  /** A view could not be loaded: that is what shows. */
  let viewBroke = $state(false);
  function broke(e: unknown): never {
    viewBroke = true;
    throw e;
  }
  $effect(() => {
    if (viewBroke || (diffShows && centre.source.kind !== 'conflict' && shows !== null)) onshown?.();
  });
</script>

{#snippet viewFailed()}
  <div class="px-glyph py-2.5" data-git-view-failed>
    <ErrorState
      scale="row"
      text={t('git.diff.viewFailed')}
      actions={[{ label: t('git.tryAgain'), onclick: () => (attempt += 1) }]}
    />
  </div>
{/snippet}

<div
  class="flex min-h-0 min-w-0 flex-1 flex-col"
  bind:clientWidth={width}
  data-git-file={source.path}
  data-git-file-source={source.kind}
>
  {#if source.kind === 'conflict'}
    {#key attempt}
      {#await conflictView()}
        <LoadingState scale="page" />
      {:then { default: MergeTool }}
        <MergeTool
          repoId={repo.id}
          path={source.path}
          header
          {visible}
          {onclose}
          onresolved={resolved}
          {onshown}
        />
      {:catch}
        {@render viewFailed()}
      {/await}
    {/key}
  {:else}
    <Bar inset="file" line data-measure="git-diff-head">
      <!-- The name says which file this is: the folders give way first. -->
      <FileCrumbs
        text={visibleText(place.name)}
        crumbs={crumbs.map((c) => ({ ...c, name: visibleText(c.name) }))}
        folder={visibleText(folder)}
        onreveal={reveal}
        data-git-file-folder
      >
        {#snippet title()}<CutText
            text={visibleText(place.name)}
            tip
            class="font-semibold"
            data-git-file-name
          />{/snippet}
      </FileCrumbs>
      <span class="flex-1" data-header-room></span>
      {#if layouts}
        <Segmented
          size="sm"
          label={t('git.diff.layout')}
          value={layout}
          items={[
            { value: 'unified', label: t('git.diff.unified') },
            { value: 'split', label: t('git.diff.split') },
          ]}
          onchange={(value) => setSplit(value === 'split')}
          data-git-layout
        />
      {/if}
      <div class="flex shrink-0 items-center gap-1.5">
        {#if previewed && !narrow}
          <ChipButton
            label={t('git.diff.preview')}
            onclick={() => tab('preview')}
            data-git-centre="preview"
          />
        {/if}
        {#if textual}
          <ChipButton label={t('git.diff.edit')} onclick={() => tab('edit')} data-git-centre="edit" />
        {/if}
        {#if narrow && (previewed || textual || lines)}
          <!-- A narrow column keeps Edit; the rest is in a menu. -->
          <Menu.Root kind="action" bind:open={more}>
            <Menu.Trigger>
              {#snippet child({ props })}
                <IconButton
                  {...props}
                  label={t('git.diff.more')}
                  icon={Ellipsis}
                  active={more || mode === 'history'}
                  steady
                  data-git-centre="more"
                />
              {/snippet}
            </Menu.Trigger>
            <Menu.Content align="end" label={t('git.diff.more')}>
              {#if previewed}
                <Menu.Item onselect={() => tab('preview')}>{t('git.diff.preview')}</Menu.Item>
              {/if}
              {#if textual}
                <Menu.Item onselect={() => tab('blame')}>{t('git.diff.blame')}</Menu.Item>
              {/if}
              {#if present && mode !== 'history'}
                <Menu.Item onselect={() => tab('history')}>{t('git.diff.history')}</Menu.Item>
              {:else if lines}
                <Menu.Toggle checked={mode === 'history'} onchange={history}>
                  {t('git.diff.history')}
                </Menu.Toggle>
              {/if}
            </Menu.Content>
          </Menu.Root>
        {:else}
          {#if textual}
            <ChipButton label={t('git.diff.blame')} onclick={() => tab('blame')} data-git-centre="blame" />
          {/if}
          {#if present && mode !== 'history'}
            <ChipButton
              label={t('git.diff.history')}
              onclick={() => tab('history')}
              data-git-centre="history"
            />
          {:else if lines}
            <ChipToggle
              label={t('git.diff.history')}
              pressed={mode === 'history'}
              onchange={history}
              data-git-centre="history"
            />
          {/if}
        {/if}
      </div>
      <!-- A ghost icon at a head's end, in the island's corner under the graph's Find: 6 px from the
           edge as from the top, 32 high and the island's 14 less 6 round. -->
      <IconButton
        label={t('git.diff.back')}
        keys={['Esc']}
        icon={X}
        iconSize={16}
        size="lg"
        corner="nested"
        class="-mr-3"
        onclick={onclose}
      />
    </Bar>
    {#if !diffShows}
      <FileHistory
        repoId={repo.id}
        path={source.path}
        {rev}
        onpick={(row) => openCommit(projectId, repo.id, row.id)}
        {onshown}
      />
    {:else}
      {#key attempt}
        {#await diffView() then { default: DiffView }}
          <DiffView
            repoId={repo.id}
            source={centre.source}
            {layout}
            tools="strip"
            {visible}
            {target}
            onopen={edit}
            onsource={(next) => repo.open(next)}
            bind:what
            bind:shows
          />
        {:catch}
          {@render viewFailed()}
        {/await}
      {/key}
    {/if}
  {/if}
</div>
