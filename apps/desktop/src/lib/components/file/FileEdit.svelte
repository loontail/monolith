<script lang="ts">
  // A file's text, in the lazily loaded editor chunk: the editor with its find bar, its menu and the
  // status line under it (in Blame with who wrote each line beside it), or the two sides of Compare,
  // or a long text line by line. The buffer lives in the open-files store, so hiding the tab keeps
  // the text, the undo history and the scroll position. A text that cannot be read says so and
  // offers Show in Explorer.
  import { untrack } from 'svelte';
  import { Button, EmptyState, LoadingState, Strip } from '$lib/components/ui';
  import { CircleX } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { FsStat } from '$lib/ipc/bindings';
  import { layout } from '$lib/stores';
  import { workspace } from '$lib/workspace';
  import { type Buffer, loadDoc } from '$lib/workspace/editor/buffer';
  import { files } from '$lib/workspace/files';
  import { lspClients } from '$lib/workspace/lsp/clients.svelte';
  import CodeActionMenu from '../workspace/lsp/CodeActionMenu.svelte';
  import CannotShow from '../viewers/CannotShow.svelte';
  import EditPreviewDialog from '../workspace/lsp/EditPreviewDialog.svelte';
  import OutputDialog from '../workspace/lsp/OutputDialog.svelte';
  import ServerReview from '../workspace/lsp/ServerReview.svelte';
  import CodeEditor from './CodeEditor.svelte';
  import CompareView from './CompareView.svelte';
  import EditorMenu from './EditorMenu.svelte';
  import FileStatus from './FileStatus.svelte';
  import FindBar from './FindBar.svelte';
  import type { FileBodyProps } from './FileTab.svelte';

  let { tab, doc, visible, mode }: FileBodyProps = $props();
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

  /**
   * Its facts as they are now, which the line viewer reads by: asked for each time it shows and
   * whenever the disk changes it while it shows (a log that grows), so a new version is indexed again.
   */
  let long = $state.raw<{ kind: 'reading' } | { kind: 'failed' } | { kind: 'ok'; stat: FsStat }>({
    kind: 'reading',
  });
  let longLate = $state(false);
  let longTurn = 0;
  let linesAttempt = $state(0);

  async function readLong(): Promise<void> {
    const turn = ++longTurn;
    // What is shown stays while it is asked for again.
    if (long.kind !== 'ok') long = { kind: 'reading' };
    const root = await files.place(doc);
    if (turn !== longTurn) return;
    if (!root) {
      doc.status = 'gone';
      return;
    }
    try {
      const r = await workspace.fsStat(root.id, [doc.target.path]);
      if (turn !== longTurn) return;
      const item = r.status === 'ok' ? r.data[0] : null;
      if (item?.stat && !item.stat.isDir) {
        // The same version is no reason to index the file again.
        const was = long.kind === 'ok' ? long.stat : null;
        if (!was || was.version.tag !== item.stat.version.tag || was.size !== item.stat.size) {
          doc.stat = item.stat;
          long = { kind: 'ok', stat: item.stat };
        }
      } else if (item?.error === 'notFound') doc.status = 'gone';
      else long = { kind: 'failed' };
    } catch {
      if (turn === longTurn) long = { kind: 'failed' };
    }
  }

  $effect(() => {
    void doc.touched;
    if (doc.status === 'tooLarge' && visible) untrack(() => void readLong());
  });

  // A spinner while its facts or the viewer's chunk take a moment.
  $effect(() => {
    if (doc.status !== 'tooLarge' || long.kind === 'failed') return;
    void linesAttempt;
    const timer = setTimeout(() => (longLate = true), WAIT_MS);
    return () => {
      clearTimeout(timer);
      longLate = false;
    };
  });

  const close = () => layout.close(tab.id);
  let again = $derived({ label: t('file.do.retry'), onclick: load });
  let away = $derived([{ label: t('file.do.closeTab'), onclick: close }]);
  let server = $derived(lspClients.stateOf(doc.key));
  const blame = () => import('./FileBlame.svelte');
  /** Counts up with Try again of Blame's code that could not be loaded. */
  let blameAttempt = $state(0);
</script>

<div
  class="flex min-h-0 flex-1 flex-col"
  data-file-edit={doc.status}
  data-lsp={server?.kind === 'server' ? server.server.status : server?.kind}
>
  {#if doc.status === 'tooLarge'}
    {#if long.kind === 'failed'}
      <CannotShow
        root={doc.root}
        path={doc.target.path}
        stat={doc.stat}
        text={t('file.state.failed')}
        failed
        action={{ label: t('file.do.retry'), onclick: () => void readLong() }}
      />
    {:else if long.kind === 'ok' && doc.root && tab.target}
      {@const stat = long.stat}
      {@const root = doc.root}
      {@const target = tab.target}
      {#key linesAttempt}
        {#await import('../viewers/LinesViewer.svelte')}
          {#if longLate}<LoadingState scale="page" text={t('file.state.opening')} />{/if}
        {:then { default: Lines }}
          <div class="min-h-0 flex-1">
            <Lines
              {root}
              {target}
              {stat}
              viewer="lines"
              {visible}
              line={tab.reveal?.line ?? null}
              onfacts={(facts) => (doc.facts = facts)}
            />
          </div>
        {:catch}
          <!-- The view's own code did not load: Try again is what helps. -->
          <CannotShow
            {root}
            path={target.path}
            stat={doc.stat}
            text={t('file.state.viewFailed')}
            failed
            action={{ label: t('file.do.retry'), onclick: () => (linesAttempt += 1) }}
          />
        {/await}
      {/key}
    {:else if longLate}
      <LoadingState scale="page" text={t('file.state.opening')} />
    {/if}
  {:else if doc.status === 'failed'}
    <CannotShow
      root={doc.root}
      path={doc.target.path}
      stat={doc.stat}
      text={t('file.state.failed')}
      failed
      action={again}
    />
  {:else if doc.status === 'gone'}
    <EmptyState scale="page" text={t('file.state.gone')} actions={away} />
  {:else if doc.status === 'refused'}
    <!-- The guard keeps it out, and Show in Explorer goes through the guard too. -->
    <EmptyState scale="page" text={t('file.state.refused')} actions={away} />
  {:else if !buffer}
    {#if late}<LoadingState scale="page" text={t('file.state.opening')} />{/if}
  {:else}
    {#if mode === 'blame' && !(doc.comparing && doc.conflict === 'changed' && buffer.pending)}
      <!-- A chunk of its own: Edit does without it. One that could not be loaded says so over the text. -->
      {#key blameAttempt}
        {#key buffer}
          {#await blame() then { default: FileBlame }}
            <FileBlame {tab} {doc} {buffer} {visible} />
          {:catch}
            <Strip icon={CircleX} tone="error" data-file-blame-failed>
              {t('file.state.viewFailed')}
              {#snippet actions()}
                <Button size="strip" variant="quiet" onclick={() => (blameAttempt += 1)}>
                  {t('file.do.retry')}
                </Button>
              {/snippet}
            </Strip>
          {/await}
        {/key}
      {/key}
    {/if}
    {@const comparing = doc.comparing && doc.conflict === 'changed' && buffer.pending}
    <div class="relative min-h-0 flex-1">
      {#if comparing}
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
    {#if !comparing}<FileStatus {tab} {doc} {buffer} {visible} />{/if}
  {/if}
</div>

{#if visible}
  <!-- What the language server's features wait for (one set, from the tab on screen). -->
  <EditPreviewDialog />
  <CodeActionMenu />
  <OutputDialog />
  <ServerReview />
{/if}
