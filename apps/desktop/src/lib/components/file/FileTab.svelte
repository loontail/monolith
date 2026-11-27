<script lang="ts" module>
  import type { Component } from 'svelte';
  import type { FileMode } from '$lib/layout/strip';
  import type { FileDoc } from '$lib/workspace/store.svelte';

  /** What every body of a file's tab is given. */
  export interface FileBodyProps {
    tab: TabRef;
    doc: FileDoc;
    visible: boolean;
  }

  type Body = Promise<{ default: Component<FileBodyProps> }>;

  // Each body is a chunk of its own, asked for by the first tab that shows it; the main chunk has
  // the header and the strips.
  const LOAD: Readonly<Record<FileMode, () => Body>> = {
    preview: () => import('./FilePreview.svelte'),
    edit: () => import('./FileEdit.svelte'),
    diff: () => import('./FileDiff.svelte'),
    blame: () => import('./FileBlame.svelte'),
  };
  // Bookkeeping, not state.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const loaded = new Map<FileMode, Body>();

  function body(mode: FileMode): Body {
    const known = loaded.get(mode);
    if (known) return known;
    const chunk = LOAD[mode]();
    loaded.set(mode, chunk);
    // One that could not be loaded is asked for again.
    chunk.catch(() => loaded.delete(mode));
    return chunk;
  }
</script>

<script lang="ts">
  // One file of a root, in one tab (files-editor.md 2.5): the header with its name, folder and the
  // chips of what it can show, at most one strip, and under them Preview, Edit, Diff or Blame. An
  // unsaved new file (2.13) is text only: no folder and no chips until Ctrl+S gives it a place.
  import { untrack } from 'svelte';
  import { ErrorState, LoadingState } from '$lib/components/ui';
  import { git } from '$lib/git';
  import { i18n } from '$lib/i18n/index.svelte';
  import { modalOpen } from '$lib/keys/modal';
  import type { TabRef } from '$lib/layout/strip';
  import { browser, keymap, layout, ui } from '$lib/stores';
  import { editorFocus } from '$lib/workspace/editorFocus.svelte';
  import { files } from '$lib/workspace/files';
  import { fileView, isPicture, rememberMode } from '$lib/workspace/modes';
  import { jumps } from '$lib/workspace/open';
  import { isPage } from '$lib/workspace/preview';
  import type { TabViewProps } from '../shell/registry';
  import FileHeader from './FileHeader.svelte';
  import FileStrip from './FileStrip.svelte';

  let { tab, visible }: TabViewProps = $props();
  const t = i18n.t;
  const id = $props.id();

  /** A spinner only for what takes a moment. */
  const WAIT_MS = 150;

  // The strip remounts a tab whose id changed (a rename), so the file is fixed for this view; it is
  // made outside any derived value, because it is state.
  const doc = untrack(() => files.open(tab));

  // A picture has its Diff only where a repository holds it (2.5): the deepest one, also in a folder
  // outside the project's (2.9), asked for each time the tab shows; a checkout the project lists
  // answers at once.
  let picture = $derived(doc !== null && doc.untitled === null && isPicture(doc.name, doc.stat));
  let located = $state(false);
  $effect(() => {
    const target = tab.target;
    if (!visible || !picture || !target) return;
    let live = true;
    untrack(() => git.locate(target)).then(
      (at) => {
        if (live) located = at.kind === 'found';
      },
      () => {
        // Not known: what the project lists decides.
      },
    );
    return () => {
      live = false;
    };
  });
  let held = $derived(
    picture && doc !== null && (located || git.checkoutOf(tab.projectId, doc.path) !== null),
  );
  let view = $derived.by(() => {
    if (!doc) return null;
    if (doc.untitled !== null) return { modes: [] as FileMode[], mode: 'edit' as const };
    return fileView({ name: doc.name, stat: doc.stat, status: doc.status, asked: tab.mode, held });
  });
  let modes = $derived(view?.modes ?? []);
  let mode = $derived(view?.mode ?? 'edit');
  let attempt = $state(0);
  let late = $state(false);
  let frame: HTMLElement | undefined = $state();

  $effect(() => {
    void mode;
    late = false;
    const timer = setTimeout(() => (late = true), WAIT_MS);
    return () => clearTimeout(timer);
  });

  // The tab it became active by may have asked for the focus; text takes it itself.
  $effect(() => {
    if (visible && mode !== 'edit' && frame && editorFocus.take(tab.id)) frame.focus({ preventScroll: true });
  });

  /** The user picks what the tab shows. */
  function show(next: FileMode): void {
    if (!doc || !tab.target || !modes.includes(next)) return;
    if (next === 'preview' && isPage(doc.name) && browser.available) {
      browser.openFile(tab.target, doc.name);
      return;
    }
    rememberMode(doc.name, next);
    // The chip's Diff is against the last commit; a row of the Changes panel asks for its own side.
    if (next === 'diff') git.setDiffSource(tab.id, null);
    layout.patch(tab.id, { mode: next });
  }

  // An HTML file's preview is a page: whether the browser can show one (nothing starts).
  $effect(() => {
    if (visible && doc && isPage(doc.name)) void browser.ensure();
  });

  // A file in conflict: its Diff chip reads Merge (git.md 2.10). The project's repositories are
  // read, and the checkout that holds the file is kept up to date while the tab shows. The watch
  // follows only whether the tab shows and has a Diff: what the reading changes in the Git state, a
  // list it reads or a new version of the file would otherwise end it and start the next one, which
  // reads again, for good, and the window would stop answering.
  let diff = $derived(modes.includes('diff'));
  $effect(() => {
    const project = tab.projectId;
    if (!visible || !project || !(diff || picture)) return;
    return untrack(() => {
      void git.ensure(project);
      return git.attach(project);
    });
  });
  $effect(() => {
    if (!visible || !doc || !diff) return;
    return git.checkoutOf(tab.projectId, doc.path)?.look('panel');
  });
  let merge = $derived(
    doc !== null &&
      diff &&
      (git.diffSource(tab.id).kind === 'conflict' || git.conflicted(tab.projectId, doc.path)),
  );
  let labels = $derived<Readonly<Record<FileMode, string>>>({
    preview: t('file.mode.preview'),
    edit: t('file.mode.edit'),
    diff: t(merge ? 'file.mode.merge' : 'file.mode.diff'),
    blame: t('file.mode.blame'),
  });

  const MODE: Readonly<Record<string, FileMode>> = {
    modePreview: 'preview',
    modeEdit: 'edit',
    modeDiff: 'diff',
    modeBlame: 'blame',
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
  <div
    class="flex h-full min-h-0 flex-col surface-ground"
    data-file-tab
    data-file-mode={mode}
    data-untitled={doc.untitled ?? undefined}
  >
    <FileHeader {tab} {doc} {modes} {mode} {labels} controls="{id}-body" onmode={show} />
    <FileStrip {tab} {doc} {mode} />
    <div
      bind:this={frame}
      id="{id}-body"
      class="relative flex min-h-0 flex-1 flex-col focus-inset"
      tabindex="-1"
      role={modes.length > 1 ? 'tabpanel' : undefined}
      aria-label={modes.length > 1 ? labels[mode] : undefined}
      data-file-body
    >
      {#key `${mode}:${attempt}`}
        {#await body(mode)}
          {#if late}<LoadingState scale="page" text={t('file.state.opening')} />{/if}
        {:then { default: Shown }}
          <Shown {tab} {doc} {visible} />
        {:catch}
          <ErrorState
            scale="page"
            text={t('file.state.viewFailed')}
            actions={[{ label: t('file.do.retry'), onclick: () => (attempt += 1) }]}
          />
        {/await}
      {/key}
    </div>
  </div>
{/if}
