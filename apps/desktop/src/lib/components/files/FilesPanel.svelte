<script lang="ts">
  // The Files panel: the field "Find in files" over the tree of the folder
  // the tab on screen belongs to (beside New chat the one its chat would start in), the results in
  // place of the tree while the field has text, and the Problems and References lists. Each folder
  // keeps its tree and its search for the run; an open panel watches its folder and looks at the
  // checkouts in it (its marks stay fresh). An archive operation that writes here has its card in
  // the panel's corner, and a drag between an archive and the tree its label at the pointer. Another
  // folder's tree, the results for the tree or the tree for the results: what shows stays until the
  // next has its rows (Handover).
  import { tick, untrack } from 'svelte';
  import { EmptyState, Handover, SearchField } from '@monolith/design-system';
  import { git } from '$lib/git';
  import { i18n } from '$lib/i18n/index.svelte';
  import { api } from '$lib/ipc/client';
  import { layout } from '$lib/stores';
  import { files } from '$lib/workspace/files';
  import {
    chatPlaceOf,
    draftWorktree,
    findOf,
    filesPanel,
    keepPlace,
    type PanelPlace,
    placeFor,
    sameWant,
    trees,
    wantOf,
  } from '$lib/workspace/filesPanel.svelte';
  import { planFiles, type ReplacePlan } from '$lib/workspace/find/plan';
  import { escapeRegex } from '$lib/workspace/find/preview';
  import { folderGlob } from '$lib/workspace/find/session.svelte';
  import { checkoutsAt, lookAt, marksOf } from '$lib/workspace/gitMarks';
  import { refusals } from '$lib/workspace/refused.svelte';
  import { archiveDrag } from '$lib/workspace/archiveDrag.svelte';
  import { archiveOps, shownAt } from '$lib/workspace/archiveOps.svelte';
  import { openFile } from '$lib/workspace/open';
  import { addProject } from '../shell/actions';
  import ArchiveCard from './ArchiveCard.svelte';
  import DragLabel from './DragLabel.svelte';
  import type { PanelContext } from '../shell/registry';
  import FileTree from './FileTree.svelte';
  import FindField from './FindField.svelte';
  import FindResults from './FindResults.svelte';
  import RefusedFolder from './RefusedFolder.svelte';
  import ReplaceDialog from './ReplaceDialog.svelte';
  import ResultList from './ResultList.svelte';

  let { context }: { context: PanelContext } = $props();
  const t = i18n.t;

  let project = $derived(context.projectId);
  /** Px, the find field's band over the tree, as drawn. */
  let band = $state(0);

  // ---- The folder ----

  let chatPlace = $derived(chatPlaceOf(context.chat, project));
  // An unsaved new file keeps the last folder; nothing else reads it.
  let want = $derived(
    project ? wantOf(layout.active, chatPlace, project, () => filesPanel.last, draftWorktree(project)) : null,
  );
  // The place found for the same folder before shows at once (the tree as it was left), while it is
  // made sure of: nothing flickers as the panel or the tab comes back.
  let place = $state.raw<PanelPlace | null>(untrack(() => filesPanel.places.of(want, project)));
  let missing = $state(false);
  let asked = 0;

  async function resolve(): Promise<void> {
    const w = want;
    const id = project;
    const n = ++asked;
    if (!w || !id) {
      place = null;
      return;
    }
    const known = filesPanel.places.of(w, id);
    if (known) {
      missing = false;
      place = keepPlace(place, known);
    }
    const [found] = await Promise.all([placeFor(w, id), refusals.check(id)]);
    if (n !== asked) return;
    filesPanel.places.found(w, id, found);
    missing = found === null;
    place = keepPlace(place, found);
    if (found && !sameWant(filesPanel.last, w)) filesPanel.last = w;
  }

  $effect(() => {
    void want;
    void project;
    untrack(() => void resolve());
  });

  let tree = $derived(place ? trees.of(place.root.path) : null);
  let find = $derived(place && project ? findOf(place.root, place.scope, project) : null);
  /**
   * The results take the tree's place once there is something of the search to show: what it
   * found, or its end. Until its first answer the tree stays as it is and the field's own spinner
   * says it searches; the panel giving way to a spinner of its own for the pause after each key
   * would make it blink as the words are typed.
   */
  let answered = $derived.by(() => {
    if (!find?.active) return false;
    const found = find.files.length > 0 || (find.namesShow && find.names.length > 0);
    return found || find.ran !== null || !(find.status === 'running' || find.status === 'waiting');
  });

  $effect(() => {
    filesPanel.find = find;
  });

  // The tree lists its top and open folders as it shows.
  $effect(() => {
    const p = place;
    const t2 = tree;
    if (p && t2) untrack(() => t2.show(p.root));
  });

  // What changes in the folder: the tree lists again, the results search again.
  $effect(() => {
    const root = place?.root;
    const t2 = tree;
    const s = find;
    if (!root) return;
    return files.watch(root, (batch) => {
      t2?.changed(batch);
      s?.changed(batch);
    });
  });

  // Git's marks, fresh while the panel shows: the project is watched, and the checkouts that meet the
  // folder are read.
  $effect(() => {
    const id = project;
    if (!id) return;
    void git.ensure(id);
    return git.attach(id);
  });
  // One string, so that a new list with the same checkouts keeps their reads.
  let checkouts = $derived(project && place ? checkoutsAt(git, project, place.root.path).join('\n') : '');
  let marked = $derived(checkouts ? checkouts.split('\n') : []);
  $effect(() => {
    const ids = marked;
    return untrack(() => lookAt(git, ids));
  });
  let marks = $derived(marksOf(git, marked));

  // ---- What a command asked for ----

  let query: HTMLInputElement | null = $state(null);
  let results: FindResults | undefined = $state();

  $effect(() => {
    const focus = layout.panelFocus('files');
    const s = find;
    if (!focus || !s) return;
    untrack(() => {
      layout.takePanelFocus('files');
      if (focus.list) filesPanel.list = focus.list;
      if (focus.find === undefined && focus.include === undefined && !focus.replace) return;
      filesPanel.list = 'tree';
      if (focus.include !== undefined) {
        s.include = focus.include;
        s.showFilter = true;
      }
      if (focus.replace) s.showReplace = true;
      const text = focus.find ?? '';
      if (text) s.query = s.regex ? escapeRegex(text) : text;
      if (text || focus.include !== undefined) void s.run();
      void tick().then(() => {
        query?.focus();
        query?.select();
      });
    });
  });

  $effect(() => {
    filesPanel.rootPath = place?.root.path ?? null;
  });

  // A folder a file's header asked for shows in the tree, which a search's results stand in for.
  $effect(() => {
    const asked = filesPanel.revealing;
    const s = find;
    const root = place?.root.path;
    if (!asked || !s || !root || asked.base.toLowerCase() !== root.toLowerCase()) return;
    untrack(() => {
      if (!s.active) return;
      s.query = '';
      s.clear();
    });
  });

  function focusTree(): void {
    document.querySelector<HTMLElement>('[data-files-panel] [data-tree-top]')?.focus();
  }

  /**
   * Back from Problems or References: the tree takes the focus (its focused row), or the query while
   * the results of a search stand in its place.
   */
  async function leaveList(): Promise<void> {
    filesPanel.list = 'tree';
    await tick();
    const top = document.querySelector<HTMLElement>('[data-files-panel] [data-tree-top]');
    if (top) top.focus();
    else query?.focus();
  }

  function backToQuery(letter?: string): void {
    const s = find;
    query?.focus();
    if (s && letter) {
      s.query += letter;
      s.edited();
    }
  }

  // ---- Replace all ----

  let confirming = $state.raw<ReplacePlan | null>(null);

  function askReplaceAll(): void {
    if (!find?.canReplaceAll) return;
    const plan = find.plan();
    if (plan && planFiles(plan) > 0) confirming = plan;
  }

  /**
   * The confirmed replace runs. The focus went back to what asked for it: Replace all, which is off
   * once the results are replaced, or a result row, which leaves the list. Then it goes to the first
   * result that stays (one that changed meanwhile, or one left out), else to the query.
   */
  async function replaceAll(plan: ReplacePlan): Promise<void> {
    confirming = null;
    const s = find;
    if (!s) return;
    await s.replace(plan);
    await tick();
    const now = document.activeElement;
    const lost =
      !now ||
      now === document.body ||
      now.closest('[data-replace-dialog], [data-find-replace-all], [data-find-results]') !== null;
    if (lost && !results?.enter()) query?.focus();
  }

  function reveal(): void {
    if (project) void api.projectReveal(project);
  }

  function retry(): void {
    if (project) void refusals.check(project).then(resolve);
  }
</script>

<!-- A pane of its own under the panel's head (../ui/scrollEdge.ts): what scrolls here passes under
     the field, or under a list's head, and ends on that head's line, from the panel's edge to the
     window's, rather than under the panel's head above them. Over the tree the field is a glass head
     (`data-over`): the tree runs on under it, seen through its frost while scrolled, and keeps its
     height free over its first row (`--head-room`). Its head goes on from the panel's (`data-head-on`):
     the line is under it, none between the two. -->
<div
  class={[
    'relative flex min-h-0 flex-1 flex-col px-1.5',
    !(filesPanel.list === 'tree' && place && find && tree) && 'pt-2.5',
  ]}
  style:--head-room="{band}px"
  data-pane
  data-head-on
  data-files-panel
>
  {#if !project}
    <EmptyState
      text={t('files.noProject')}
      actions={[{ label: t('files.addProject'), onclick: () => void addProject() }]}
    />
  {:else if filesPanel.list !== 'tree'}
    <ResultList list={filesPanel.list} projectId={project} {marks} onback={() => void leaveList()} />
  {:else if place && find && tree}
    <div
      bind:offsetHeight={band}
      class="relative z-sticky -mx-1.5 flex shrink-0 flex-col px-1.5 py-2.5"
      data-pane-head
      data-over
    >
      <FindField
        session={find}
        projectId={project}
        bind:ref={query}
        onfirst={() => results?.enter()}
        onleave={focusTree}
        onreplaceall={askReplaceAll}
      />
    </div>
    <Handover
      key={`${place.root.path}\u0000${answered ? 'find' : 'tree'}`}
      value={{ place, find, tree, active: answered }}
      data-files-view
    >
      {#snippet children(view)}
        {#if view.active}
          <FindResults
            bind:this={results}
            session={view.find}
            root={view.place.root}
            {marks}
            onquery={backToQuery}
            onreplaceall={askReplaceAll}
          />
        {:else}
          <FileTree
            tree={view.tree}
            root={view.place.root}
            scope={view.place.scope}
            {marks}
            onfind={(folder) => filesPanel.findIn({ include: folderGlob(folder) })}
          />
        {/if}
      {/snippet}
    </Handover>
  {:else if missing}
    {#if refusals.of(project)}
      <RefusedFolder reason={refusals.of(project)} onreveal={reveal} onretry={retry} />
    {:else}
      <EmptyState text={t('files.rootFailed')} actions={[{ label: t('ui.tryAgain'), onclick: retry }]} />
    {/if}
  {:else}
    <!-- Its folder is being found: the field stands where it will, and the tree's room under it, so
         nothing moves when they come. -->
    <div class="mb-1.5 shrink-0" inert aria-hidden="true" data-files-waiting>
      <SearchField placeholder={t('find.placeholder')} lead={14} inset={10} tabindex={-1} />
    </div>
    <div class="min-h-0 flex-1"></div>
  {/if}
  {#if place && archiveOps.card && shownAt(archiveOps.card, { kind: 'files', base: place.root.path })}
    {@const root = place}
    <!-- 8 px into the panel's corner: the card's radius is the panel's less that (its own corner is
         the island's), one curve with the panel's. -->
    <div class="absolute inset-x-2 bottom-2 z-float">
      <ArchiveCard
        class="rounded-nested"
        card={archiveOps.card}
        onopen={(path) => openFile({ scope: root.scope, base: root.root.path, path }, null)}
      />
    </div>
  {/if}
</div>

{#if archiveDrag.current && !archiveDrag.current.home && (archiveDrag.current.over || archiveDrag.current.refused || archiveDrag.current.source.kind === 'archive')}
  <DragLabel drag={archiveDrag.current} />
{/if}

{#if find}
  <ReplaceDialog
    plan={confirming}
    session={find}
    onconfirm={(plan) => void replaceAll(plan)}
    oncancel={() => (confirming = null)}
  />
{/if}
