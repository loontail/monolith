<script lang="ts">
  // A file tab's editor (W3-14), in the lazily loaded editor chunk: the toolbar (the path,
  // the "edited by" mark, read-only and dirty state), the banners, and the editor or Compare.
  // Its footer (line and column, encoding, line breaks, the language server) stands under it until
  // the Files area has its own places for these (FE-1). The buffer lives in the
  // open-files store, so hiding the tab (the strip unmounts it) keeps the text, the undo
  // history and the scroll position.
  //
  // Size bands (spike-ide recs 16-17): up to 5 MB everything; above that, or with a line
  // over 128 KiB, the plain editor; above 20 MB a placeholder that opens the file outside.
  //
  // W4-03: the changes Claude made here that wait for review show in the editor with Keep and
  // Revert (`editor/review.ts`), and "Review N" in the toolbar opens the chat's review.
  import Bot from '@lucide/svelte/icons/bot';
  import { untrack } from 'svelte';
  import { Button } from '$lib/components/ui/button/index.js';
  import { mention, mentionPath } from '$lib/chat/mentions';
  import { appendBlock, rangeMention, selectedLines } from '$lib/chat/ranges';
  import { i18n } from '$lib/i18n/index.svelte';
  import { modalOpen } from '$lib/keys/modal';
  import { CHAT_TAB } from '$lib/layout/strip';
  import { app, keymap, layout, notices, sessions, ui } from '$lib/stores';
  import { workspace } from '$lib/workspace';
  import type { Buffer } from '$lib/workspace/editor/buffer';
  import { loadDoc } from '$lib/workspace/editor/buffer';
  import { normPath } from '$lib/workspace/agents';
  import { REVIEW_EVENT, type ReviewAction, type ReviewMark, setReview } from '$lib/workspace/editor/review';
  import { files, review, reviewChatsOf } from '$lib/workspace/files';
  import { openReview, openTarget } from '$lib/workspace/open';
  import HeaderBar from '../shell/HeaderBar.svelte';
  import type { TabViewProps } from '../shell/registry';
  import CodeEditor from './CodeEditor.svelte';
  import CompareView from './CompareView.svelte';
  import ConflictBanner from './ConflictBanner.svelte';
  import CodeActionMenu from './lsp/CodeActionMenu.svelte';
  import EditorFooter from './EditorFooter.svelte';
  import EditPreviewDialog from './lsp/EditPreviewDialog.svelte';
  import LspCard from './lsp/LspCard.svelte';
  import LspStatus from './lsp/LspStatus.svelte';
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

  // W4-03: the changes of this file that wait for review, as the editor marks them.
  let key = $derived(doc?.root ? normPath(doc.path) : '');
  let pending = $derived(key ? review.pendingIn(reviewChatsOf(layout.key), key) : []);
  let marks = $derived(
    pending.map((p): ReviewMark => ({
      change: p.change,
      label: t('review.inFile', { chat: p.title || t('review.title') }),
      keep: t('review.keep'),
      revert: t(p.change.kind === 'created' ? 'review.revertCreated' : 'review.revert'),
      note: review.errors.has(p.change.id)
        ? t(`review.error.${review.errors.get(p.change.id) ?? 'failed'}`)
        : null,
      busy: review.busy.has(`${p.chatId}|${key}`),
      canRevert: p.change.kind !== 'opaque' && !doc?.isDirty,
    })),
  );
  /** What the editor was last handed (one dispatch per real change). */
  let handed = '';
  let handedTo: Buffer | null = null;
  $effect(() => {
    const b = buffer;
    const list = marks;
    if (!b) return;
    const sign = JSON.stringify(list.map((m) => [m.change.id, m.label, m.note, m.busy, m.canRevert]));
    untrack(() => {
      if (sign === handed && b === handedTo) return;
      handed = sign;
      handedTo = b;
      b.apply({ effects: setReview.of(list) });
    });
  });

  /** Keep and Revert from the editor's marks (clicks only). */
  function onreview(event: Event): void {
    const { id, action } = (event as CustomEvent<ReviewAction>).detail;
    const p = pending.find((x) => x.change.id === id);
    if (!p) return;
    if (action === 'keep') review.keep(p.chatId, [p.change]);
    else void review.revert(p.chatId, p.path, [id]);
  }
  let pane: HTMLElement | undefined = $state();
  $effect(() => {
    const el = pane;
    if (!el) return;
    el.addEventListener(REVIEW_EVENT, onreview);
    return () => el.removeEventListener(REVIEW_EVENT, onreview);
  });

  // "Add to chat" and "Edit with Claude…": the file or the selected lines as text in the draft
  // of the project's chat (C4: nothing is sent).
  let chatId = $derived(layout.chatId);
  let target = $derived(chatId ? sessions.get(chatId) : undefined);
  let selected = $derived((doc?.cursor.selected ?? 0) > 0);

  function reference(): string | null {
    const id = chatId;
    if (!id || !doc || !buffer) return null;
    const chat = app.chat(id);
    const cwd = target?.init?.cwd ?? (chat ? (app.project(chat.session.projectId)?.path ?? null) : null);
    const path = mentionPath(doc.path, cwd);
    return selected ? rangeMention(path, selectedLines(buffer.state)) : mention(path);
  }

  function addToChat(): void {
    const text = reference();
    if (!chatId || !target || !text) return;
    const draft = target.draft;
    sessions.editDraft(chatId, `${draft.trim() ? draft.replace(/\s*$/u, ' ') : ''}${text} `);
    notices.push('info', t('review.added', { text }));
  }

  function editWithClaude(): void {
    const text = reference();
    if (!chatId || !target || !text) return;
    sessions.editDraft(chatId, appendBlock(target.draft, `Edit ${text}: `));
    layout.activate(CHAT_TAB);
  }

  /** "Review N": the chat that made the first waiting change. */
  function openTheReview(): void {
    const first = pending[0];
    if (first) openReview(first.chatId, t('review.title'), { file: key });
  }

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
    // No request: the next one shows its line, even the same line again (W4-05's results).
    if (key === '|') revealed = '';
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

  // Ctrl+S saves the file on screen; Save All is in the tab's menu.
  function onkeydown(event: KeyboardEvent): void {
    if (!visible) return;
    const at = { terminal: ui.terminalFocused, modal: modalOpen(), chat: false };
    if (keymap.match(event, at) !== 'save') return;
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

<div class="flex h-full min-h-0 flex-col surface-ground" data-file-view data-editor-pane bind:this={pane}>
  <HeaderBar pad={18}>
    <span class="min-w-0 truncate font-semibold">{crumbs.at(-1)}</span>
    <span class="min-w-0 shrink-[999] truncate text-muted">{crumbs.slice(0, -1).join('/')}</span>
    {#snippet end()}
      <span class="flex min-w-0 shrink items-center gap-2 text-caption text-faint">
        {#if edited}
          <span
            class="flex max-w-[360px] min-w-0 items-center gap-1 text-caption text-muted"
            title={t('editor.editedBy', { chat: edited.title })}
            data-edited-by
          >
            <Bot class="size-3 shrink-0" />
            <span class="truncate">
              {t('editor.editedByAgo', { chat: edited.title, ago: ago(edited.at) })}
            </span>
          </span>
        {/if}
        {#if target && buffer}
          {#if selected}
            <button
              type="button"
              class="h-5 rounded-xs px-1.5 text-caption text-muted hover:bg-hover hover:text-fg"
              title={t('review.editWith.title')}
              data-edit-with-claude
              onclick={editWithClaude}
            >
              {t('review.editWith')}
            </button>
          {/if}
          <button
            type="button"
            class="h-5 rounded-xs px-1.5 text-caption text-muted hover:bg-hover hover:text-fg"
            title={t('review.addToChat.title')}
            data-add-to-chat
            onclick={addToChat}
          >
            {t('review.addToChat')}
          </button>
        {/if}
        {#if pending.length > 0}
          <button
            type="button"
            class="h-5 rounded-xs border border-line-strong px-1.5 text-caption text-fg hover:bg-hover"
            title={t('review.openFile')}
            data-review-open={pending.length}
            onclick={openTheReview}
          >
            {t('review.open', { count: pending.length })}
          </button>
        {/if}
        {#if doc?.saving}
          <span class="text-caption">{t('editor.saving')}</span>
        {:else if doc?.isDirty && doc.blocker() === 'agent'}
          <span class="text-caption" data-autosave-waiting>{t('editor.waitingAgent')}</span>
        {/if}
        {#if readOnly}
          <span class="rounded-xs px-1.5 text-caption ring-1 ring-line">{t('editor.readOnly')}</span>
        {/if}
      </span>
    {/snippet}
  </HeaderBar>

  {#if !doc || doc.status === 'loading'}
    <p class="p-6 text-base text-faint">{t('editor.loading')}</p>
  {:else if doc.status === 'tooLarge'}
    <div class="flex flex-col items-start gap-3 p-6 text-base" data-too-large>
      <p class="text-nav">{t('editor.tooLarge', { size: size(doc.bytes) })}</p>
      <p class="text-muted">{t('editor.tooLargeHint')}</p>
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
    <p class="p-6 text-base text-muted" role="status">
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
    <div
      class="flex h-7 shrink-0 items-center justify-end gap-1 overflow-hidden border-t border-line px-3 text-caption text-muted"
      data-editor-bar
    >
      <LspStatus {doc} />
      <EditorFooter {doc} {buffer} onreopen={(encoding) => void reopen(encoding)} />
    </div>
  {/if}
</div>

{#if visible}
  <!-- W4-10: what the language server's features wait for (one set, from the tab on screen). -->
  <EditPreviewDialog />
  <CodeActionMenu />
  <OutputDialog />
{/if}
