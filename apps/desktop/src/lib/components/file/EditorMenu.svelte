<script lang="ts">
  // The menu of a right click in the text: what its language server offers, the
  // clipboard, and what to do with the selection. "Add to message" only writes into the draft of the
  // open chat; nothing is sent (hard constraint 4).
  import { EditorView } from '@codemirror/view';
  import { type Snippet, tick } from 'svelte';
  import { ContextMenu } from '@monolith/design-system';
  import {
    ClipboardPaste,
    Copy,
    FileSearch,
    GitCommitHorizontal,
    Lightbulb,
    Locate,
    Paperclip,
    Pen,
    Scissors,
    TextAlignStart,
    TextSearch,
  } from '@monolith/design-system/icons';
  import { mention, mentionPath } from '$lib/chat/mentions';
  import { rangeMention, selectedLines } from '$lib/chat/ranges';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { TabRef } from '$lib/layout/strip';
  import { app, layout, notices, sessions } from '$lib/stores';
  import { caretCommit, showCaretCommit } from '$lib/workspace/editor/blame';
  import type { Buffer } from '$lib/workspace/editor/buffer';
  import { copyText } from '$lib/workspace/external';
  import { type EditorCommands, editorCommands } from '$lib/workspace/lsp/features';
  import type { FileDoc } from '$lib/workspace/store.svelte';
  import { filePath } from '../shell/paths';

  interface Props {
    tab: TabRef;
    doc: FileDoc;
    buffer: Buffer;
    /** The text. */
    children: Snippet;
  }

  let { tab, doc, buffer, children }: Props = $props();
  const t = i18n.t;

  const SERVED = ['definition', 'references', 'rename', 'quickFix', 'format'] as const;

  let open = $state(false);
  let commands = $state.raw<EditorCommands | null>(null);
  /** Blame tells who wrote the caret's line: its commit's card is offered. */
  let blamed = $state(false);
  let selected = $derived(doc.cursor.selected > 0);
  let chat = $derived(layout.chatId ? app.chat(layout.chatId) : undefined);
  let session = $derived(layout.chatId ? sessions.get(layout.chatId) : undefined);

  /** A right click beside the selection goes there first, as in any editor. */
  function oncontextmenu(event: MouseEvent): void {
    const view = buffer.view;
    if (!view) return;
    commands = view.state.facet(editorCommands)[0] ?? null;
    const at = event.button === 2 ? view.posAtCoords({ x: event.clientX, y: event.clientY }) : null;
    const inside =
      at !== null && view.state.selection.ranges.some((r) => !r.empty && r.from <= at && at <= r.to);
    if (at !== null && !inside) view.dispatch({ selection: { anchor: at }, userEvent: 'select.pointer' });
    blamed = caretCommit(view.state) !== null;
  }

  /** The text has the focus again before the command runs: the menu gives it back as it closes. */
  async function run(command: (view: EditorView) => unknown): Promise<void> {
    open = false;
    await tick();
    const view = buffer.view;
    if (!view) return;
    view.focus();
    command(view);
  }

  const text = () => {
    const { state } = buffer;
    return state.selection.ranges.map((r) => state.sliceDoc(r.from, r.to)).join(state.lineBreak);
  };

  /** Copy says so, as every menu row that copies does; what Cut did shows in the text. */
  async function copy(cut: boolean): Promise<void> {
    try {
      await navigator.clipboard.writeText(text());
    } catch {
      notices.push('error', t('ui.clipboardFailed'));
      return;
    }
    if (cut) await run((view) => view.dispatch(view.state.replaceSelection(''), { userEvent: 'delete.cut' }));
    else notices.push('info', t('paths.copied'));
  }

  async function paste(): Promise<void> {
    try {
      const held = await navigator.clipboard.readText();
      await run((view) =>
        view.dispatch(view.state.replaceSelection(held), { userEvent: 'input.paste', scrollIntoView: true }),
      );
    } catch {
      notices.push('error', t('ui.clipboardFailed'));
    }
  }

  /** The file or its selected lines, into the open chat's draft. */
  function addToMessage(): void {
    if (!chat || !session || chat.session.archived) return;
    const cwd = session.init?.cwd ?? app.project(chat.session.projectId)?.path ?? null;
    const path = mentionPath(doc.path, cwd);
    const what = selected ? rangeMention(path, selectedLines(buffer.state)) : mention(path);
    const draft = session.draft;
    sessions.editDraft(chat.session.id, `${draft.trim() ? draft.replace(/\s*$/u, ' ') : ''}${what} `);
    notices.push('info', t('file.added', { text: what }));
  }

  function findInFiles(): void {
    const line = text().split(/\r?\n/u)[0] ?? '';
    layout.openPanel('files', { find: line });
  }
</script>

<ContextMenu.Root bind:open>
  <ContextMenu.Trigger>
    {#snippet child({ props })}
      <div {...props} class="h-full min-h-0" oncontextmenucapture={oncontextmenu}>
        {@render children()}
      </div>
    {/snippet}
  </ContextMenu.Trigger>
  <ContextMenu.Content label={t('file.menu.label')}>
    {#if blamed}
      <ContextMenu.Item icon={GitCommitHorizontal} onselect={() => void run(showCaretCommit)}>
        {t('file.menu.lineCommit')}
      </ContextMenu.Item>
      <ContextMenu.Divider />
    {/if}
    {#if commands && SERVED.some((what) => commands?.[what]())}
      {@const server = commands}
      {#if server.definition()}
        <ContextMenu.Item icon={Locate} keys="F12" onselect={() => void run(server.run.definition)}>
          {t('file.menu.definition')}
        </ContextMenu.Item>
      {/if}
      {#if server.references()}
        <ContextMenu.Item icon={TextSearch} keys="Shift F12" onselect={() => void run(server.run.references)}>
          {t('file.menu.references')}
        </ContextMenu.Item>
      {/if}
      {#if server.rename()}
        <ContextMenu.Item icon={Pen} keys="F2" onselect={() => void run(server.run.rename)}>
          {t('file.menu.rename')}
        </ContextMenu.Item>
      {/if}
      {#if server.quickFix()}
        <ContextMenu.Item icon={Lightbulb} keys="Ctrl ." onselect={() => void run(server.run.quickFix)}>
          {t('file.menu.quickFix')}
        </ContextMenu.Item>
      {/if}
      {#if server.format()}
        <ContextMenu.Item
          icon={TextAlignStart}
          keys="Shift Alt F"
          onselect={() => void run(server.run.format)}
        >
          {t('file.menu.format')}
        </ContextMenu.Item>
      {/if}
      <ContextMenu.Divider />
    {/if}
    {#if selected}
      {#if doc.writable}
        <ContextMenu.Item icon={Scissors} keys="Ctrl X" onselect={() => void copy(true)}>
          {t('file.menu.cut')}
        </ContextMenu.Item>
      {/if}
      <ContextMenu.Item icon={Copy} keys="Ctrl C" onselect={() => void copy(false)}>
        {t('file.menu.copy')}
      </ContextMenu.Item>
    {/if}
    {#if doc.writable}
      <ContextMenu.Item icon={ClipboardPaste} keys="Ctrl V" onselect={() => void paste()}>
        {t('file.menu.paste')}
      </ContextMenu.Item>
    {/if}
    {#if selected || doc.writable}<ContextMenu.Divider />{/if}
    {#if chat && session && !chat.session.archived}
      <ContextMenu.Item icon={Paperclip} onselect={addToMessage}>
        {t('file.menu.addToMessage')}
      </ContextMenu.Item>
    {/if}
    {#if selected}
      <ContextMenu.Item icon={FileSearch} keys="Ctrl Shift F" onselect={findInFiles}>
        {t('file.menu.findInFiles')}
      </ContextMenu.Item>
    {/if}
    <ContextMenu.Item
      icon={Copy}
      onselect={() => void copyText(`${filePath(tab) ?? doc.path}:${doc.cursor.line}`)}
    >
      {t('file.menu.copyPathLine')}
    </ContextMenu.Item>
  </ContextMenu.Content>
</ContextMenu.Root>
