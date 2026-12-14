<script lang="ts">
  // The status line under a text, in Edit and Blame: where the caret is, which goes to a line as
  // Ctrl+G does; the indent, the encoding, the line breaks, the language and its server, each opening
  // its choice (a menu, a list over the line, or the server's actions); and the two switches of how
  // the text shows. A narrow one leaves out the server's name first (its mark stays), then the
  // encoding and the line breaks. What the choices set holds for this tab; the switches are the app's
  // settings Wrap lines and Show spaces (Settings, Editor): every open text follows them at once.
  import { tick } from 'svelte';
  import { CutText, Menu, PickList, Popover, Pressable, StateMark, Tip } from '@monolith/design-system';
  import { Check, Pilcrow, TextWrap } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { TabRef } from '$lib/layout/strip';
  import { POP_WIDTH } from '@monolith/design-system/sizes';
  import { keymap, lsp, settings, ui } from '$lib/stores';
  import { cn } from '@monolith/design-system/utils';
  import type { Buffer } from '$lib/workspace/editor/buffer';
  import { languageNames, standInOf } from '$lib/workspace/editor/languages';
  import {
    autoText,
    breaksText,
    encodingText,
    ENCODINGS,
    indentText,
    languageText,
    positionText,
    serverFact,
  } from '$lib/workspace/fileFacts';
  import { reopenDoc } from '$lib/workspace/files';
  import type { Indentation } from '$lib/workspace/indent';
  import { activeLsp } from '$lib/workspace/lsp/active.svelte';
  import { lspClients } from '$lib/workspace/lsp/clients.svelte';
  import { servedLanguage } from '$lib/workspace/lsp/languages';
  import type { FileDoc } from '$lib/workspace/store.svelte';
  import { runAction } from '../shell/actions';
  import { fileStatus, type StatusList } from './status.svelte';

  interface Props {
    tab: TabRef;
    doc: FileDoc;
    buffer: Buffer;
    visible: boolean;
  }

  let { tab, doc, buffer, visible }: Props = $props();
  const t = i18n.t;

  /**
   * Px of the line under which the server's name goes, and then the encoding and the line breaks;
   * between them a long name is cut first.
   */
  const NO_SERVER_NAME = 560;
  const NO_FILE_FACTS = 400;
  /** Px between the line and what opens over it. */
  const OVER = 6;

  let width = $state(0);
  let line: HTMLElement | null = $state(null);
  // A line without a width yet (its tab hidden) leaves nothing out.
  let named = $derived(width === 0 || width >= NO_SERVER_NAME);
  let full = $derived(width === 0 || width >= NO_FILE_FACTS);
  /** An unsaved new file has no place yet: no line to go to by Ctrl+G, no server. */
  let unsaved = $derived(doc.untitled !== null);
  let wrap = $derived(settings.get('editor.wrapLines'));
  let spaces = $derived(settings.get('editor.showSpaces'));

  let indentOpen = $state(false);
  let encodingOpen = $state(false);
  let breaksOpen = $state(false);
  let languageOpen = $state(false);
  let serverOpen = $state(false);

  /**
   * An item: lit under the pointer, on a ground of its own while its choice is open or it is on; as
   * round as the first and the last, in the island's corners (`nested-1.5` on the line).
   */
  const item = (on: boolean, more?: string) =>
    cn(
      'inline-flex h-chip shrink-0 items-center gap-1.5 rounded-nested px-1.5',
      on ? 'row-chosen text-fg' : 'over:bg-hover over:text-fg',
      more,
    );
  const fact = (name: string, value: string) => t('file.status.fact', { name, value });

  // ---- The lists over the line ----

  let listOpen = $state(false);
  let list = $state<StatusList>('language');
  let listAnchor = $state<HTMLElement | null>(null);
  let encodingItem = $state<HTMLButtonElement | null>(null);
  let languageItem = $state<HTMLButtonElement | null>(null);
  let query = $state('');
  let languages = $state.raw<readonly string[]>([]);

  /**
   * Opens a list over the item whose menu asked for it, once that menu is gone; over the line where a
   * narrow one leaves that item out.
   */
  async function openList(next: StatusList): Promise<void> {
    query = '';
    list = next;
    const at = next === 'language' ? languageItem : encodingItem;
    listAnchor = at?.isConnected ? at : line;
    if (next === 'language') languages = languageNames();
    await tick();
    requestAnimationFrame(() => (listOpen = true));
  }

  // A strip asks for a list of the line ("Reopen with").
  $effect(() => {
    const asked = fileStatus.take(tab.id);
    if (asked) void openList(asked);
  });

  $effect(() => {
    if (!listOpen) query = '';
  });

  let listTitle = $derived(
    t(
      list === 'language'
        ? 'file.status.highlightAs'
        : list === 'reopen'
          ? 'file.status.reopen'
          : 'file.status.saveWith',
    ),
  );

  // ---- Indent ----

  const INDENTS: readonly { id: string; indent: Indentation }[] = [2, 4, 8].map((size) => ({
    id: String(size),
    indent: { tabs: false, size },
  }));
  let tabs = $derived<Indentation>({ tabs: true, size: doc.indentation.tabs ? doc.indentation.size : 4 });
  let indentId = $derived(doc.indentation.tabs ? 'tabs' : String(doc.indentation.size));

  function indent(id: string): void {
    buffer.setIndent(INDENTS.find((one) => one.id === id)?.indent ?? tabs);
  }

  // ---- Encoding ----

  let shownEncodings = $derived(
    ENCODINGS.filter(([id, label]) => `${id} ${t(label)}`.toLowerCase().includes(query.trim().toLowerCase())),
  );
  /** The file's encoding among those it can be read in or saved with; null: none of them. */
  let encodingNow = $derived(
    ENCODINGS.find(([id]) => id.toLowerCase() === doc.meta?.encoding.toLowerCase())?.[0] ?? null,
  );

  function encoding(id: string): void {
    const saves = list === 'saveWith';
    listOpen = false;
    if (!saves) {
      void reopenDoc(doc, id);
      return;
    }
    // A Unicode file keeps its byte order mark, or has the one its encoding needs.
    const bom = id.startsWith('UTF-16') || (id === 'UTF-8' && doc.meta?.encoding === 'UTF-8' && doc.meta.bom);
    void buffer.saveWith({ encoding: id, bom });
  }

  // ---- Line breaks ----

  const BREAKS = ['lf', 'crlf'] as const;

  // ---- Language: the file's, and the grammar that colours it ----

  /** The language of a file another language's grammar colours ("Svelte"). */
  let standIn = $derived(standInOf(doc.name));
  /** It is coloured by the grammar its name chose. */
  let automatic = $derived(doc.language === doc.autoLanguage);
  let languageTip = $derived(
    automatic && standIn && doc.language
      ? t('file.status.highlighting', { language: doc.language })
      : t('file.status.language'),
  );
  /** Highlight as: the grammar its name chose, plain text, or the one picked from the list. */
  let pick = $derived(automatic ? 'auto' : doc.language === null ? 'plain' : 'picked');

  function highlight(value: string): void {
    if (value === 'auto') void buffer.setLanguage(doc.autoLanguage);
    else if (value === 'plain') void buffer.setLanguage(null);
  }

  let shownLanguages = $derived(
    languages.filter((one) => one.toLowerCase().includes(query.trim().toLowerCase())),
  );

  function language(next: string | null): void {
    listOpen = false;
    void buffer.setLanguage(next);
  }

  // ---- The language server ----

  let entry = $derived(lspClients.entryKeyOf(doc.key));
  let served = $derived(lspClients.stateOf(doc.key));
  let server = $derived(served?.kind === 'server' ? served.server : null);
  /** The catalog's language of the file, and what the manager says of it (Settings). */
  let catalogLanguage = $derived(servedLanguage(doc.name)?.language ?? null);
  let view = $derived(catalogLanguage ? lsp.language(catalogLanguage) : null);
  let serverNow = $derived(unsaved ? null : serverFact(view, served));
  let serverName = $derived(server?.name ?? view?.name ?? '');

  // What Settings says of the file's language: read once, locally.
  $effect(() => {
    if (visible && catalogLanguage && !unsaved) void lsp.ensure();
  });

  /** Settings, Editor and terminal, at the file's language. */
  function languageSettings(): void {
    serverOpen = false;
    ui.openSettings('editor', catalogLanguage ? { row: catalogLanguage } : null);
  }
</script>

<!-- A list over the line, as a menu's: it opens on the choice there is now, checked at the right. -->
{#snippet choices(
  label: string,
  placeholder: string,
  rows: readonly { value: string; label: string; hint?: string }[],
  current: string | null,
  onpick: (value: string) => void,
)}
  <PickList.Root bind:value={query} {label} {current}>
    <PickList.Field {placeholder} spellcheck={false} />
    <PickList.List max={PickList.listPx({ rows: 8 })}>
      {#each rows as row (row.value)}
        <PickList.Item value={row.value} label={row.label} hint={row.hint} onselect={() => onpick(row.value)}>
          {#snippet right()}{#if row.value === current}<Check size={16} class="text-fg" />{/if}{/snippet}
        </PickList.Item>
      {/each}
      <PickList.Empty />
    </PickList.List>
  </PickList.Root>
{/snippet}

<!-- Its first and last items stand in the island's foot corners, 6 px from its ends as from its foot
     (35 = 1 + 6 + 22 + 6), the island's 14 less 6 round, as the head's controls over it; its first
     words 16 px from the edge and its last mark 15, as the header's name and its last icon. -->
<div
  bind:this={line}
  bind:clientWidth={width}
  class="flex h-[calc(var(--space-chip)+--spacing(3)+1px)] shrink-0 items-center gap-0.5 border-t border-line px-1.5 text-caption whitespace-nowrap text-muted nested-1.5"
  role="group"
  aria-label={t('file.status.label')}
  data-file-status
>
  {#if unsaved}
    <CutText text={positionText(doc.cursor)} class="px-2.5" data-status="position" />
  {:else}
    <Tip text={t('file.status.goTo')} keys={keymap.caps('goToLine')} side="top">
      {#snippet children({ props })}
        <Pressable
          {...props}
          inset
          class={item(false, 'min-w-0 shrink px-2.5')}
          aria-label={fact(t('file.status.position'), positionText(doc.cursor))}
          onclick={() => runAction('goToLine')}
          data-status="position"
        >
          <CutText text={positionText(doc.cursor)} />
        </Pressable>
      {/snippet}
    </Tip>
  {/if}
  <span class="min-w-2 flex-1"></span>

  <Menu.Root kind="action" bind:open={indentOpen}>
    <Menu.Trigger>
      {#snippet child({ props })}
        <Tip text={t('file.status.indent')} side="top" names>
          {#snippet children({ props: tip })}
            <Pressable
              {...props}
              {...tip}
              inset
              class={item(indentOpen)}
              aria-label={fact(t('file.status.indent'), indentText(doc.indentation))}
              data-status="indent"
            >
              {indentText(doc.indentation)}
            </Pressable>
          {/snippet}
        </Tip>
      {/snippet}
    </Menu.Trigger>
    <Menu.Content side="top" align="end" offset={OVER} width={POP_WIDTH.sm} label={t('file.status.indent')}>
      <Menu.Picks value={indentId} onchange={indent} label={t('file.status.indent')}>
        {#each INDENTS as one (one.id)}
          <Menu.Pick value={one.id}>{t('file.status.nSpaces', { size: one.indent.size })}</Menu.Pick>
        {/each}
        <Menu.Pick value="tabs">{t('file.status.useTabs')}</Menu.Pick>
      </Menu.Picks>
      <Menu.Divider />
      <Menu.Item
        why={doc.writable ? undefined : t('file.readOnly')}
        onselect={() => buffer.convertIndent({ ...doc.indentation, tabs: false })}
      >
        {t('file.status.toSpaces')}
      </Menu.Item>
      <Menu.Item
        why={doc.writable ? undefined : t('file.readOnly')}
        onselect={() => buffer.convertIndent({ ...doc.indentation, tabs: true })}
      >
        {t('file.status.toTabs')}
      </Menu.Item>
    </Menu.Content>
  </Menu.Root>

  {#if full && doc.meta}
    {@const meta = doc.meta}
    <Menu.Root kind="action" bind:open={encodingOpen}>
      <Menu.Trigger>
        {#snippet child({ props })}
          <Tip text={t('file.status.encoding')} side="top" names>
            {#snippet children({ props: tip })}
              <Pressable
                {...props}
                {...tip}
                bind:ref={encodingItem}
                inset
                class={item(encodingOpen || (listOpen && list !== 'language'))}
                aria-label={fact(t('file.status.encoding'), encodingText(meta))}
                data-status="encoding"
              >
                {encodingText(meta)}
              </Pressable>
            {/snippet}
          </Tip>
        {/snippet}
      </Menu.Trigger>
      <Menu.Content
        side="top"
        align="end"
        offset={OVER}
        width={POP_WIDTH.sm}
        label={t('file.status.encoding')}
      >
        {#if !unsaved}
          <Menu.Item
            more
            why={doc.isDirty ? t('file.status.reopenDirty') : undefined}
            onselect={() => void openList('reopen')}
          >
            {t('file.status.reopen')}
          </Menu.Item>
        {/if}
        <Menu.Item
          more
          why={doc.writable ? undefined : t('file.readOnly')}
          onselect={() => void openList('saveWith')}
        >
          {t('file.status.saveWith')}
        </Menu.Item>
      </Menu.Content>
    </Menu.Root>
  {/if}

  {#if full}
    <!-- Not a setting: a pick rewrites the file's line breaks, and says so. -->
    <Menu.Root kind="action" bind:open={breaksOpen}>
      <Menu.Trigger disabled={!doc.writable}>
        {#snippet child({ props })}
          <Tip text={t('file.status.breaks')} side="top" names>
            {#snippet children({ props: tip })}
              <Pressable
                {...props}
                {...tip}
                inset
                why={doc.writable ? undefined : t('file.readOnly')}
                class={item(breaksOpen)}
                aria-label={fact(t('file.status.breaks'), breaksText(doc.eolKind))}
                data-status="breaks"
              >
                {breaksText(doc.eolKind)}
              </Pressable>
            {/snippet}
          </Tip>
        {/snippet}
      </Menu.Trigger>
      <Menu.Content side="top" align="end" offset={OVER} width={280} label={t('file.status.breaks')}>
        {#each BREAKS as kind (kind)}
          {#if doc.eolKind !== kind}
            <Menu.Item detail={t('file.status.rewrites')} onselect={() => buffer.setEol(kind)}>
              {t(kind === 'lf' ? 'file.status.toLf' : 'file.status.toCrlf')}
            </Menu.Item>
          {/if}
        {/each}
      </Menu.Content>
    </Menu.Root>
  {/if}

  <Menu.Root kind="action" bind:open={languageOpen}>
    <Menu.Trigger>
      {#snippet child({ props })}
        <Tip text={languageTip} side="top" names={languageTip === t('file.status.language')}>
          {#snippet children({ props: tip })}
            <Pressable
              {...props}
              {...tip}
              bind:ref={languageItem}
              inset
              class={item(languageOpen || (listOpen && list === 'language'), 'min-w-0 shrink')}
              aria-label={fact(t('file.status.language'), languageText(doc, standIn))}
              data-status="language"
            >
              <CutText text={languageText(doc, standIn)} />
            </Pressable>
          {/snippet}
        </Tip>
      {/snippet}
    </Menu.Trigger>
    <Menu.Content
      side="top"
      align="end"
      offset={OVER}
      width={POP_WIDTH.md}
      label={t('file.status.highlightAs')}
    >
      <Menu.Label>{t('file.status.highlightAs')}</Menu.Label>
      <Menu.Picks value={pick} onchange={highlight}>
        <Menu.Pick value="auto" detail={autoText(standIn)}>
          {doc.autoLanguage ?? t('file.status.plain')}
        </Menu.Pick>
        {#if doc.autoLanguage !== null}
          <Menu.Pick value="plain">{t('file.status.plain')}</Menu.Pick>
        {/if}
        {#if pick === 'picked'}
          <Menu.Pick value="picked">{doc.language}</Menu.Pick>
        {/if}
      </Menu.Picks>
      <Menu.Item more onselect={() => void openList('language')}>{t('file.status.otherLanguage')}</Menu.Item>
    </Menu.Content>
  </Menu.Root>

  {#if serverNow}
    {@const now = serverNow}
    <Popover.Root bind:open={serverOpen}>
      <Popover.Trigger>
        {#snippet child({ props })}
          <Tip text={now.state} side="top">
            {#snippet children({ props: tip })}
              <Pressable
                {...props}
                {...tip}
                inset
                class={item(serverOpen, 'min-w-0 shrink-[4]')}
                aria-label={fact(t('file.status.server'), serverName)}
                data-status="server"
                data-server={now.mark}
              >
                <StateMark state={now.mark} size="badge" label="" />
                {#if named}<CutText text={serverName} />{/if}
              </Pressable>
            {/snippet}
          </Tip>
        {/snippet}
      </Popover.Trigger>
      <Popover.Content
        side="top"
        align="end"
        offset={OVER}
        width={260}
        label={t('file.status.server')}
        data-file-status-list="server"
      >
        <Popover.Head title={serverName}>
          {#snippet right()}<CutText text={now.state} class="px-2 text-label text-muted" />{/snippet}
        </Popover.Head>
        <!-- Their clicks must be the user's own: rows, not a menu's. -->
        <div class="grid" role="group" aria-label={t('file.status.server')}>
          {#if entry && server}
            {@const key = entry}
            <Popover.Action
              label={t('file.status.restart')}
              onclick={(e) => {
                serverOpen = false;
                void lspClients.restart(key, e);
              }}
            />
            {#if server.status === 'running'}
              <Popover.Action
                label={t('file.status.stop')}
                onclick={(e) => {
                  serverOpen = false;
                  void lspClients.stop(key, e);
                }}
              />
            {/if}
            <Popover.Action
              label={t('file.status.output')}
              onclick={(e) => {
                serverOpen = false;
                void lspClients.showOutput(key, e);
              }}
            />
          {:else if entry && served?.kind === 'untrusted'}
            {@const key = entry}
            <Popover.Action
              label={t('file.status.trust')}
              onclick={(e) => {
                serverOpen = false;
                lspClients.trust(key, e);
              }}
            />
          {:else if entry && served?.kind === 'needsReview'}
            {@const key = entry}
            <Popover.Action
              label={t('file.status.review')}
              onclick={() => {
                serverOpen = false;
                activeLsp.reviewing = key;
              }}
            />
          {:else if entry && served?.kind === 'error'}
            {@const key = entry}
            <Popover.Action
              label={t('file.status.restart')}
              onclick={(e) => {
                serverOpen = false;
                void lspClients.restart(key, e);
              }}
            />
          {:else if view?.state === 'notInstalled' || served?.kind === 'notConfigured'}
            <Popover.Action label={t('file.status.install')} onclick={languageSettings} />
          {:else}
            <Popover.Action label={t('file.status.settings')} onclick={languageSettings} />
          {/if}
        </div>
      </Popover.Content>
    </Popover.Root>
  {/if}

  <!-- 12 px of space before the two switches, not a short line in the row. -->
  <span class="w-2 shrink-0" aria-hidden="true"></span>
  <Tip text={t('file.status.wrap')} side="top" names>
    {#snippet children({ props })}
      <Pressable
        {...props}
        inset
        pressed={wrap}
        class={item(wrap, 'w-8 justify-center px-0')}
        aria-label={t('file.status.wrap')}
        onclick={() => void settings.set('editor.wrapLines', !wrap)}
        data-status="wrap"
      >
        <TextWrap size={14} />
      </Pressable>
    {/snippet}
  </Tip>
  <Tip text={t('file.status.showSpaces')} side="top" names>
    {#snippet children({ props })}
      <Pressable
        {...props}
        inset
        pressed={spaces}
        class={item(spaces, 'w-8 justify-center px-0')}
        aria-label={t('file.status.showSpaces')}
        onclick={() => void settings.set('editor.showSpaces', !spaces)}
        data-status="spaces"
      >
        <Pilcrow size={14} />
      </Pressable>
    {/snippet}
  </Tip>
</div>

<Popover.Root bind:open={listOpen}>
  <Popover.Content
    anchor={listAnchor}
    side="top"
    align="end"
    offset={OVER}
    width={POP_WIDTH.md}
    label={listTitle}
    data-file-status-list={list}
  >
    <Popover.Head title={listTitle} />
    {#if list === 'language'}
      {@render choices(
        listTitle,
        t('file.status.findLanguage'),
        [
          ...(query.trim() === '' ? [{ value: '', label: t('file.status.plain') }] : []),
          ...shownLanguages.map((one) => ({ value: one, label: one })),
        ],
        doc.language ?? '',
        (value) => language(value === '' ? null : value),
      )}
    {:else}
      {@render choices(
        listTitle,
        t('file.status.findEncoding'),
        shownEncodings.map(([id, label]) => ({ value: id, label: id, hint: t(label) })),
        encodingNow,
        encoding,
      )}
    {/if}
  </Popover.Content>
</Popover.Root>
