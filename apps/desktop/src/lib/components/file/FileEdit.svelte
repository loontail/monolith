<script lang="ts">
  // A file's text (files-editor.md 2.8), in the lazily loaded editor chunk: the editor with its find
  // bar and its menu, or the two sides of Compare, or a long text line by line. The buffer lives in
  // the open-files store, so hiding the tab keeps the text, the undo history and the scroll position.
  import { untrack } from 'svelte';
  import { EmptyState, ErrorState, LoadingState } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { FsStat } from '$lib/ipc/bindings';
  import { layout } from '$lib/stores';
  import { workspace } from '$lib/workspace';
  import { type Buffer, loadDoc } from '$lib/workspace/editor/buffer';
  import { files } from '$lib/workspace/files';
  import { lspClients } from '$lib/workspace/lsp/clients.svelte';
  import CodeActionMenu from '../workspace/lsp/CodeActionMenu.svelte';
  import EditPreviewDialog from '../workspace/lsp/EditPreviewDialog.svelte';
  import LspCard from '../workspace/lsp/LspCard.svelte';
  import OutputDialog from '../workspace/lsp/OutputDialog.svelte';
  import CodeEditor from './CodeEditor.svelte';
  import CompareView from './CompareView.svelte';
  import EditorMenu from './EditorMenu.svelte';
  import FindBar from './FindBar.svelte';
  import type { FileBodyProps } from './FileTab.svelte';

  let { tab, doc, visible }: FileBodyProps = $props();
  const t = i18n.t;

  /** A spinner only for what takes a moment. */
  const WAIT_MS = 150;

  let buffer = $derived(doc.status === 'ready' ? (doc.buffer as Buffer | null) : null);
  let late = $state(false);

  function load(): void {
    if (doc.loading) return;
    doc.loading = loadDoc(doc, files).finally(() => {
      doc.loading = null;
    });
  }

  // Read the file the first time, again after a failure when the tab shows, and look at the disk when
  // a loaded one comes back on screen (the watcher may have been busy).
  $effect(() => {
    const shown = visible;
    untrack(() => {
      if (doc.loading) return;
      const again = shown && ['failed', 'gone', 'refused'].includes(doc.status);
      if (!doc.buffer && (doc.status === 'loading' || again)) load();
      else if (doc.buffer && shown) void doc.buffer.diskChanged();
    });
  });

  $effect(() => {
    if (doc.status !== 'loading') return;
    const timer = setTimeout(() => (late = true), WAIT_MS);
    return () => {
      clearTimeout(timer);
      late = false;
    };
  });

  /** The place the tab was asked to show, once per request. */
  function reveal(): void {
    const at = tab.reveal;
    if (!buffer?.view || !at || doc.revealed === at.n) return;
    doc.revealed = at.n;
    const line = at.line ?? (at.find ? buffer.find(at.find) : null);
    if (line !== null) buffer.reveal({ line, from: at.from, to: at.to });
  }
  $effect(() => {
    void tab.reveal;
    void buffer;
    if (visible) untrack(reveal);
  });

  // ---- A text over the editor's limit, line by line ----

  let long = $state.raw<FsStat | null>(null);
  $effect(() => {
    const { root, status } = doc;
    if (status !== 'tooLarge' || !root) return;
    void workspace
      .fsStat(root.id, [doc.target.path])
      .then((r) => (long = r.status === 'ok' ? (r.data[0]?.stat ?? null) : null))
      .catch(() => (long = null));
  });

  const close = () => layout.forceClose([doc.key]);
  let again = $derived([{ label: t('file.do.retry'), onclick: load }]);
  let away = $derived([{ label: t('file.do.closeTab'), onclick: close }]);
  let server = $derived(lspClients.stateOf(doc.key));
</script>

<div
  class="flex min-h-0 flex-1 flex-col"
  data-file-edit={doc.status}
  data-lsp={server?.kind === 'server' ? server.server.status : server?.kind}
>
  {#if doc.status === 'tooLarge'}
    {#if long && doc.root && tab.target}
      {@const stat = long}
      {@const root = doc.root}
      {@const target = tab.target}
      {#await import('../workspace/viewers/LinesViewer.svelte') then { default: Lines }}
        <div class="min-h-0 flex-1">
          <Lines {root} {target} {stat} viewer="lines" {visible} line={tab.reveal?.line ?? null} />
        </div>
      {/await}
    {/if}
  {:else if doc.status === 'failed'}
    <ErrorState scale="page" text={t('file.state.failed')} actions={again} />
  {:else if doc.status === 'gone'}
    <EmptyState scale="page" text={t('file.state.gone')} actions={away} />
  {:else if doc.status === 'refused'}
    <EmptyState scale="page" text={t('file.state.refused')} actions={away} />
  {:else if !buffer}
    {#if late}<LoadingState scale="page" text={t('file.state.opening')} />{/if}
  {:else}
    <!-- The language server's first-start card and its stopped state, until FE-4's strips. -->
    <LspCard {doc} />
    <div class="relative min-h-0 flex-1">
      {#if doc.comparing && doc.conflict === 'changed' && buffer.pending}
        <CompareView {buffer} {doc} />
      {:else}
        {#key buffer}
          <EditorMenu {tab} {doc} {buffer}>
            <CodeEditor {buffer} tabId={tab.id} {visible} onattach={reveal} />
          </EditorMenu>
          {#if doc.find?.open}<FindBar {buffer} find={doc.find} />{/if}
        {/key}
      {/if}
    </div>
  {/if}
</div>

{#if visible}
  <!-- What the language server's features wait for (one set, from the tab on screen). -->
  <EditPreviewDialog />
  <CodeActionMenu />
  <OutputDialog />
{/if}
