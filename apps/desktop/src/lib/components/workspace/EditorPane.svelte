<script lang="ts">
  // A file tab's editor (W3-14), in the lazily loaded editor chunk: the toolbar (the path,
  // the "edited by" mark, read-only and dirty state), the banners, the editor or Compare,
  // and the footer. The buffer lives in the open-files store, so hiding the tab (the strip
  // unmounts it) keeps the text, the undo history and the scroll position.
  //
  // Size bands (spike-ide recs 16-17): up to 5 MB everything; above that, or with a line
  // over 128 KiB, the plain editor; above 20 MB a placeholder that opens the file outside.
  import Bot from '@lucide/svelte/icons/bot';
  import { untrack } from 'svelte';
  import { Button } from '$lib/components/ui/button/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { shortcutFor } from '$lib/keys';
  import { layout, notices } from '$lib/stores';
  import { cn } from '$lib/utils';
  import { workspace } from '$lib/workspace';
  import type { Buffer } from '$lib/workspace/editor/buffer';
  import { loadDoc } from '$lib/workspace/editor/buffer';
  import { files } from '$lib/workspace/files';
  import { openTarget } from '$lib/workspace/open';
  import type { TabViewProps } from '../layout/tab-kinds';
  import CodeEditor from './CodeEditor.svelte';
  import CompareView from './CompareView.svelte';
  import ConflictBanner from './ConflictBanner.svelte';
  import EditorFooter from './EditorFooter.svelte';
  import CodeActionMenu from './lsp/CodeActionMenu.svelte';
  import EditPreviewDialog from './lsp/EditPreviewDialog.svelte';
  import LspCard from './lsp/LspCard.svelte';
  import OutputDialog from './lsp/OutputDialog.svelte';

  let { tab, visible }: TabViewProps = $props();
  const t = i18n.t;

  // The open file of this tab: created here, outside any derived value (it is state). The
  // strip remounts a tab whose id changed (a rename), so the doc is fixed for this view.
  const doc = untrack(() => files.open(tab));
  let buffer = $derived(doc?.status === 'ready' ? (doc.buffer as Buffer | null) : null);
  let crumbs = $derived(
    tab.target ? [tab.target.base.split('\\').pop() ?? '', ...tab.target.path.split('/')] : [],
  );
  let edited = $derived(doc ? files.editedBy(layout.key, doc.path) : null);

  // Read the file the first time, again after a failure when the tab shows, and look at the
  // disk when a loaded tab comes back on screen (the watcher may have been busy).
  $effect(() => {
    const d = doc;
    const shown = visible;
    if (!d) return;
    untrack(() => {
      if (d.loading) return;
      if (
        !d.buffer &&
        (d.status === 'loading' || (shown && (d.status === 'failed' || d.status === 'gone')))
      ) {
        d.loading = loadDoc(d, files).finally(() => {
          d.loading = null;
        });
      } else if (d.buffer && shown) void d.buffer.diskChanged();
    });
  });

  /** The line a link asked for (or the Edit's text), once per request. */
  let revealed = '';
  function reveal(): void {
    const b = buffer;
    if (!b) return;
    const key = `${tab.line ?? ''}|${tab.find ?? ''}`;
    if (key === '|' || key === revealed) return;
    revealed = key;
    const line = tab.line && tab.line > 0 ? tab.line : tab.find ? b.find(tab.find) : null;
    if (line) b.reveal(line);
  }
  $effect(() => {
    void tab.line;
    void tab.find;
    if (buffer?.view && visible) untrack(reveal);
  });

  // Ctrl+S saves the file on screen (lib/keys.ts); Save All is in the tab's menu.
  function onkeydown(event: KeyboardEvent): void {
    if (!visible || shortcutFor(event) !== 'save') return;
    event.preventDefault();
    void buffer?.save({ explicit: true });
  }

  /** Compare's right side, while it is open. */
  let compared: (() => string) | null = null;

  /** Leaves Compare; its right side becomes the buffer unless `discard`. */
  function leaveCompare(discard = false): void {
    if (!doc?.comparing) return;
    const text = compared?.();
    doc.comparing = false;
    if (!discard && text !== undefined) buffer?.applyText(text);
  }

  function toggleCompare(): void {
    if (!doc) return;
    if (doc.comparing) leaveCompare();
    else doc.comparing = true;
  }

  function keepMine(): void {
    leaveCompare();
    void buffer?.keepMine();
  }

  function takeDisk(): void {
    leaveCompare(true);
    buffer?.takeDisk();
  }

  function closeTab(): void {
    if (doc) layout.forceClose([doc.key]);
  }

  async function reopen(encoding: string): Promise<void> {
    const d = doc;
    if (!d || d.isDirty || d.loading) return;
    d.loading = loadDoc(d, files, encoding).finally(() => {
      d.loading = null;
    });
  }

  async function external(target: 'default' | 'explorer'): Promise<void> {
    const d = doc;
    if (!d?.root) return;
    const r = await workspace.openExternal(d.root.id, d.target.path, target, null, null);
    if (r.status === 'error' && r.error.code === 'executable') notices.push('info', t('editor.executable'));
  }

  const size = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  function ago(ms: number): string {
    const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
    if (s < 60) return `${s} s ago`;
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    return `${Math.round(s / 3600)} h ago`;
  }
  let readOnly = $derived(!!doc && doc.status === 'ready' && !doc.writable);
</script>

<svelte:window {onkeydown} />

<div class="flex h-full min-h-0 flex-col bg-background" data-file-view data-editor-pane>
  <div class="flex h-8 shrink-0 items-center gap-1 border-b border-border px-4 text-[12px] text-faint">
    {#each crumbs as crumb, i (i)}
      {#if i > 0}<span aria-hidden="true">›</span>{/if}
      <span class={cn('truncate', i === crumbs.length - 1 && 'text-muted-foreground')}>{crumb}</span>
    {/each}
    <span class="ml-auto flex shrink-0 items-center gap-2">
      {#if edited}
        <span
          class="flex max-w-[360px] min-w-0 items-center gap-1 text-[11.5px] text-muted-foreground"
          title={t('editor.editedBy', { chat: edited.title })}
          data-edited-by
        >
          <Bot class="size-3 shrink-0" />
          <span class="truncate">{t('editor.editedByAgo', { chat: edited.title, ago: ago(edited.at) })}</span>
        </span>
      {/if}
      {#if doc?.saving}
        <span class="text-[11.5px]">{t('editor.saving')}</span>
      {:else if doc?.isDirty && doc.blocker() === 'agent'}
        <span class="text-[11.5px]" data-autosave-waiting>{t('editor.waitingAgent')}</span>
      {/if}
      {#if readOnly}
        <span class="rounded-[4px] px-1.5 text-[11px] ring-1 ring-border">{t('editor.readOnly')}</span>
      {/if}
    </span>
  </div>

  {#if !doc || doc.status === 'loading'}
    <p class="p-6 text-[13px] text-faint">{t('editor.loading')}</p>
  {:else if doc.status === 'tooLarge'}
    <div class="flex flex-col items-start gap-3 p-6 text-[13px]" data-too-large>
      <p class="text-body">{t('editor.tooLarge', { size: size(doc.bytes) })}</p>
      <p class="text-muted-foreground">{t('editor.tooLargeHint')}</p>
      <div class="flex gap-2">
        <Button size="sm" variant="secondary" onclick={() => void external('default')}>
          {t('editor.openExternally')}
        </Button>
        <Button size="sm" variant="ghost" onclick={() => void external('explorer')}>
          {t('editor.reveal')}
        </Button>
        <!-- W3-06b's large-text viewer: the lines, read-only, without loading the whole file. -->
        <Button
          size="sm"
          variant="ghost"
          onclick={() => {
            if (tab.target) openTarget(tab.target, { kind: 'text', size: doc?.bytes ?? 0 }, { keep: true });
          }}
        >
          {t('editor.openReadOnly')}
        </Button>
      </div>
    </div>
  {:else if doc.status !== 'ready' || !buffer}
    <p class="p-6 text-[13px] text-muted-foreground" role="status">
      {doc.status === 'gone'
        ? t('editor.gone')
        : doc.status === 'binary'
          ? t('editor.binary')
          : t('editor.failed')}
    </p>
  {:else}
    <ConflictBanner
      {doc}
      {buffer}
      oncompare={toggleCompare}
      onkeepmine={keepMine}
      ontakedisk={takeDisk}
      onclosetab={closeTab}
    />
    <!-- W4-10: the language server's first-start card (L16) and its stopped state. -->
    <LspCard {doc} />
    <div class="relative min-h-0 flex-1">
      {#if doc.comparing && doc.conflict === 'changed' && buffer.pending}
        <CompareView {buffer} register={(current) => (compared = current)} />
      {:else}
        {#key buffer}
          <CodeEditor {buffer} focus={visible} onattach={reveal} />
        {/key}
      {/if}
    </div>
    <EditorFooter {doc} {buffer} onreopen={(e) => void reopen(e)} />
  {/if}
</div>

{#if visible}
  <!-- W4-10: what the language server's features wait for (one set, from the tab on screen). -->
  <EditPreviewDialog />
  <CodeActionMenu />
  <OutputDialog />
{/if}
