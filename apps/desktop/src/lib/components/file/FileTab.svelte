<script lang="ts" module>
  import type { Component } from 'svelte';
  import type { FileMode } from '$lib/layout/strip';
  import type { FileDoc } from '$lib/workspace/store.svelte';

  /** What every body of a file's tab is given. */
  export interface FileBodyProps {
    tab: TabRef;
    doc: FileDoc;
    visible: boolean;
    /** What the tab shows: Edit's body shows Blame too. */
    mode: FileMode;
  }

  type Body = Promise<{ default: Component<FileBodyProps> }>;
  type BodyKind = Exclude<FileMode, 'blame'>;

  // Each body is a chunk of its own, asked for by the first tab that shows it; the main chunk has
  // the header and the strips. Blame is the editor with who wrote each line beside it: switching
  // between the two keeps the editor.
  const LOAD: Readonly<Record<BodyKind, () => Body>> = {
    preview: () => import('./FilePreview.svelte'),
    edit: () => import('./FileEdit.svelte'),
    diff: () => import('./FileDiff.svelte'),
    history: () => import('./FileLog.svelte'),
  };
  // Bookkeeping, not state.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const loaded = new Map<BodyKind, Body>();

  const kindOf = (mode: FileMode): BodyKind => (mode === 'blame' ? 'edit' : mode);

  function body(kind: BodyKind): Body {
    const known = loaded.get(kind);
    if (known) return known;
    const chunk = LOAD[kind]();
    loaded.set(kind, chunk);
    // One that could not be loaded is asked for again.
    chunk.catch(() => loaded.delete(kind));
    return chunk;
  }
</script>

<script lang="ts">
  // One file of a root, in one tab: the header with its name, the folders it is in and the
  // pills of what it can show, at most one strip, and under them Preview, Edit (with Blame), a Diff
  // or History. An unsaved new file is text only: no folder and no pills until Ctrl+S gives it a place.
  // Another pill picked: what shows stays until the next body has something to show (Handover).
  import { untrack } from 'svelte';
  import { Handover, LoadingState } from '$lib/components/ui';
  import { git } from '$lib/git';
  import { AHEAD_MS, blameState, blames, whenIdle } from '$lib/git/blames.svelte';
  import { seemsInHead } from '$lib/git/marks';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { modalOpen } from '$lib/keys/modal';
  import type { TabRef } from '$lib/layout/strip';
  import { browser, keymap, layout, ui } from '$lib/stores';
  import { editorFocus } from '$lib/workspace/editorFocus.svelte';
  import { files } from '$lib/workspace/files';
  import { editorMode, fileView, isPicture, isText, rememberMode } from '$lib/workspace/modes';
  import { jumps } from '$lib/workspace/open';
  import { isPage } from '$lib/workspace/preview';
  import type { TabViewProps } from '../shell/registry';
  import CannotShow from '../viewers/CannotShow.svelte';
  import { loadBlameCode } from './blameCode';
  import FileHeader from './FileHeader.svelte';
  import FileStrip from './FileStrip.svelte';
  import { scrollsUnder } from './pane';

  let { tab, visible }: TabViewProps = $props();
  const t = i18n.t;
  const id = $props.id();

  // The strip remounts a tab whose id changed (a rename), so the file is fixed for this view; it is
  // made outside any derived value, because it is state.
  const doc = untrack(() => files.open(tab));

  /** A file with a place, not an unsaved new one. */
  let placed = $derived(doc !== null && doc.untitled === null);
  /** What is not text has no Merge. */
  let bytes = $derived(placed && doc !== null && (doc.status === 'binary' || !isText(doc.name, doc.stat)));
  // Where a repository holds it: the deepest one, also in a folder outside the project's, asked for
  // each time the tab shows; until it answers (or where it cannot) a checkout the project lists
  // decides.
  let found = $state.raw<{ repo: RepoState; path: string } | null>(null);
  $effect(() => {
    const target = tab.target;
    if (!visible || !placed || !target) return;
    let live = true;
    untrack(() => git.locate(target)).then(
      (at) => {
        if (live) found = at.kind === 'found' ? { repo: at.repo, path: at.path } : null;
      },
      () => {
        // Not known: what the project lists decides.
      },
    );
    return () => {
      live = false;
    };
  });
  /**
   * HEAD holds the file: it has Blame and History, which a new file has once it was committed. Until
   * the core says so for this HEAD, what the status says; null while that is not read either.
   */
  let tracked = $derived.by(() => {
    if (!placed || !doc) return false;
    if (!found) return git.seemsInHead(tab.projectId, doc.path);
    const known = found.repo.inHead(found.path);
    if (known !== undefined) return known;
    const changes = found.repo.detail?.files;
    return changes ? seemsInHead(changes, found.path) : null;
  });
  // Asked again for each HEAD: a commit brings the pills of what it added.
  $effect(() => {
    if (visible && found?.repo.head?.oid) void found.repo.askInHead(found.path);
  });
  /** A file in conflict: Merge, its Diff, is one of its pills. */
  let merge = $derived(
    placed &&
      doc !== null &&
      !bytes &&
      (git.diffSource(tab.id).kind === 'conflict' || git.conflicted(tab.projectId, doc.path)),
  );
  let view = $derived.by(() => {
    if (!doc) return null;
    if (doc.untitled !== null) return { modes: [] as FileMode[], mode: 'edit' as const };
    return fileView({ name: doc.name, stat: doc.stat, status: doc.status, asked: tab.mode, tracked, merge });
  });
  /**
   * An HTML file the browser can show: the header opens its page there, and its Preview, the
   * static page in the tab, is left for where the browser shows none.
   */
  let page = $derived(placed && doc !== null && isPage(doc.name) && browser.available);
  let modes = $derived(
    (view?.modes ?? []).filter((m) => !(page && m === 'preview' && view?.mode !== 'preview')),
  );
  let mode = $derived(view?.mode ?? 'edit');
  let kind = $derived(kindOf(mode));
  let attempt = $state(0);
  let frame: HTMLElement | undefined = $state();

  // The tab it became active by may have asked for the focus; text takes it itself.
  $effect(() => {
    if (visible && !editorMode(mode) && frame && editorFocus.take(tab.id))
      frame.focus({ preventScroll: true });
  });

  /** The user picks what the tab shows. */
  function show(next: FileMode): void {
    if (!doc || !tab.target || !modes.includes(next)) return;
    rememberMode(doc.name, next);
    // Merge is the diff of the conflict; a row of the Changes panel asks for its own side.
    if (next === 'diff') git.setDiffSource(tab.id, null);
    layout.patch(tab.id, { mode: next });
  }

  /** The page of an HTML file in a browser tab. */
  function openPage(): void {
    if (doc && tab.target) browser.openFile(tab.target, doc.name);
  }

  // An HTML file's page: whether the browser can show one (nothing starts).
  $effect(() => {
    if (visible && doc && isPage(doc.name)) void browser.ensure();
  });

  // Merge, Blame and History read the project's repositories, and the checkout that holds the file
  // is kept up to date while the tab shows. The watch follows only whether the tab shows: what the
  // reading changes in the Git state, a list it reads or a new version of the file would otherwise
  // end it and start the next one, which reads again, for good, and the window would stop answering.
  $effect(() => {
    const project = tab.projectId;
    if (!visible || !project || !placed) return;
    return untrack(() => {
      void git.ensure(project);
      return git.attach(project);
    });
  });
  $effect(() => {
    if (!visible || !doc || !placed) return;
    return (found?.repo ?? git.checkoutOf(tab.projectId, doc.path))?.look('panel');
  });
  // Blame opens at once: while the tab shows a file it can blame, the blame of the file as it is
  // now is read ahead when the page is idle (its checkout is looked at meanwhile), and Blame's code
  // is loaded.
  let blamable = $derived(modes.includes('blame'));
  $effect(() => {
    if (!visible || !found || !blamable) return;
    const state = blameState(found.repo, found.path);
    if (state !== null) return blames.ahead(found.repo, found.path, state);
  });
  $effect(() => {
    if (visible && blamable) return whenIdle(loadBlameCode, AHEAD_MS);
  });
  let labels = $derived<Readonly<Record<FileMode, string>>>({
    preview: t('file.mode.preview'),
    edit: t('file.mode.edit'),
    diff: t(merge ? 'file.mode.merge' : 'file.mode.diff'),
    blame: t('file.mode.blame'),
    history: t('file.mode.history'),
  });
  /** A diff of text shows Unified or Split: not one of bytes, a picture or a document. */
  let layouts = $derived(
    mode === 'diff' && !merge && doc !== null && !bytes && !isPicture(doc.name, doc.stat),
  );

  const MODE: Readonly<Record<string, FileMode>> = {
    modePreview: 'preview',
    modeEdit: 'edit',
    modeDiff: 'diff',
    modeBlame: 'blame',
    modeHistory: 'history',
  };

  function onkeydown(event: KeyboardEvent): void {
    if (!visible || !doc || event.defaultPrevented) return;
    const at = { terminal: ui.terminalFocused, modal: modalOpen(), chat: false, file: true };
    const action = keymap.match(event, at);
    if (action === null) return;
    const next = MODE[action];
    if (next) {
      if (modes.includes(next) && next !== mode) {
        show(next);
        editorFocus.request(tab.id);
      }
    } else if (action === 'save') void doc.buffer?.save({ format: true, byUser: true });
    else if (action === 'jumpBack') jumps.back();
    else if (action === 'jumpForward') jumps.forward();
    else return;
    event.preventDefault();
  }
</script>

<svelte:window {onkeydown} />

{#if doc}
  <!-- A pane (./pane.ts): its head's line closes what scrolls under it, and meets the split of a
       view that stands in columns. -->
  <div
    class="flex h-full min-h-0 flex-col surface-ground"
    data-pane
    data-file-tab
    data-file-mode={mode}
    data-untitled={doc.untitled ?? undefined}
  >
    <FileHeader
      {tab}
      {doc}
      {modes}
      {mode}
      {labels}
      {layouts}
      controls="{id}-body"
      onmode={show}
      onpage={page ? openPage : undefined}
    />
    <FileStrip {tab} {doc} {mode} />
    <div
      bind:this={frame}
      id="{id}-body"
      class="relative flex min-h-0 flex-1 flex-col focus-inset"
      tabindex="-1"
      role={modes.length > 1 ? 'tabpanel' : undefined}
      aria-label={modes.length > 1 ? labels[mode] : undefined}
      data-file-body
      {@attach scrollsUnder}
    >
      <!-- Another mode: the body that shows stays until the next one has read what it shows. -->
      <Handover key="{kind}:{attempt}" value={{ kind, mode }} data-file-bodies>
        {#snippet children(shown)}
          {#await body(shown.kind)}
            <LoadingState scale="page" />
          {:then { default: Shown }}
            <Shown {tab} {doc} {visible} mode={shown.mode} />
          {:catch}
            <!-- The view's own code did not load: Try again is what helps. -->
            <CannotShow
              root={doc.root}
              path={doc.target.path}
              stat={doc.stat}
              text={t('file.state.viewFailed')}
              failed
              action={{ label: t('file.do.retry'), onclick: () => (attempt += 1) }}
            />
          {/await}
        {/snippet}
      </Handover>
    </div>
  </div>
{/if}
