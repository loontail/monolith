<script lang="ts">
  // What Search finds: a field, what it looks in, and the rows by group. With nothing
  // typed the recent chats and the places every window has. The rows are search/all.ts's, the files
  // search/finder's, what was written in the chats search/messages'. What is known as the text is
  // typed comes first (chats by their titles, commands, settings), what the core answers a moment
  // later after it (what was written in the chats, then the files), so a group that arrives never
  // pushes down the rows on screen, nor takes the light from the row Enter would run.
  import { signOf } from '@monolith/design-system/identity';
  import { untrack } from 'svelte';
  import {
    AccountAvatar,
    Chips,
    Keys,
    PickControl,
    PickList,
    Spinner,
    StateMark,
    CutText,
    Tip,
    type CutPart,
  } from '@monolith/design-system';
  import { FileSearch, MessageSquare } from '@monolith/design-system/icons';
  import { accountLetter } from '$lib/accounts/names';
  import { chatMark, markText } from '$lib/attention/marks';
  import { minute } from '$lib/git/minute.svelte';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { ChatHit, ProjectId, SessionListItem } from '$lib/ipc/client';
  import type { TabTarget } from '$lib/layout/strip';
  import { plainPlace, plainTitle } from '$lib/layout/title';
  import {
    ALL_ROWS,
    chatHits,
    chatRows,
    commandRows,
    RECENT_CHATS,
    SCOPE_ROWS,
    settingRows,
    wordsOf,
    type MessageRow,
  } from '$lib/search/all';
  import type { FileRow } from '$lib/search/files';
  import { FileFinder } from '$lib/search/finder.svelte';
  import { MessageFinder } from '$lib/search/messages.svelte';
  import { accountFacts, hitText, projectFacts, settingsIndex, type SettingsHit } from '$lib/settings/index';
  import { accounts, app, keymap, layout, lsp, sessions, ui, worktreeSetup } from '$lib/stores';
  import { SEARCH_SCOPES, type SearchScope } from '$lib/stores/ui.svelte';
  import { openFile } from '$lib/workspace/open';
  import { entryOf, SETTINGS_ICONS } from '../settings/sections';
  import { worktreeOf } from './actions';
  import { commandLabel, shownCommands, type Command } from './commands';
  import { chatTitle } from './registry';
  import { TILE_STATUS } from './side';
  import { readAgain } from './start';

  /** `onopened`: a row brought this tab; the keyboard goes into it. */
  let { onopened }: { onopened: (tab: string) => void } = $props();

  const t = i18n.t;

  /** The places every window has, while nothing is typed. */
  const FIRST: readonly string[] = ['new-chat', 'find-file', 'git', 'browser', 'terminal'];
  /** Projects whose files are looked through. */
  const MAX_PROJECTS = 5;

  const SCOPE_LABEL: Readonly<Record<SearchScope, MessageKey>> = {
    all: 'shell.search.all',
    chats: 'shell.search.chats',
    files: 'shell.search.files',
    commands: 'shell.search.commands',
    settings: 'shell.search.settings',
  };
  const scopes = SEARCH_SCOPES.map((value) => ({ value, label: t(SCOPE_LABEL[value]) }));

  const control = new PickControl();

  let scope = $derived(ui.searchScope);
  let query = $derived(ui.search.query);
  let text = $derived((query.startsWith('>') ? query.slice(1) : query).trim());
  let words = $derived(wordsOf(text));
  let empty = $derived(words.length === 0);
  let cap = $derived(scope === 'all' ? ALL_ROWS : SCOPE_ROWS);
  const looksIn = (group: SearchScope) => scope === 'all' || scope === group;

  // Another scope starts at its first row.
  $effect(() => {
    void scope;
    untrack(() => control.typed());
  });

  // ---- Chats ----

  // A chat a limit stopped says until when, by the clock.
  $effect(() => {
    if (app.sessions.some((c) => c.limitStop)) return minute.follow();
  });

  const messages = new MessageFinder(() => (looksIn('chats') ? text : ''));
  let found = $derived.by(() => {
    if (!looksIn('chats')) return chatHits([], [], () => undefined, chatTitle);
    const rows = chatRows(app.sessions, words, chatTitle);
    const titled =
      empty && scope === 'all'
        ? rows.filter((row) => !row.item.session.archived).slice(0, RECENT_CHATS)
        : rows;
    return chatHits(titled, messages.hits, (id) => app.chat(id), chatTitle);
  });
  let titled = $derived(found.titled);
  let written = $derived(found.written);
  let shownTitled = $derived(empty ? titled.slice(0, SCOPE_ROWS) : titled.slice(0, cap));
  let shownWritten = $derived(written.slice(0, Math.max(0, cap - shownTitled.length)));
  let moreChats = $derived(
    scope === 'all' && !empty && titled.length + written.length > shownTitled.length + shownWritten.length,
  );
  let chatsGroup = $derived(
    shownTitled.length + shownWritten.length > 0 ||
      (looksIn('chats') && (messages.failed || messages.slow || !app.chatsRead)),
  );
  /**
   * Chats whose titles match stand first (so do the chats while they are read); with none, what was
   * written in them comes after the rest.
   */
  let chatsFirst = $derived(shownTitled.length > 0 || (looksIn('chats') && !app.chatsRead));

  // ---- Files: the project in view, then the others that have a tab ----

  const places = untrack((): ProjectId[] => {
    const [only] = app.projects.length === 1 ? app.projects : [];
    const ids = [layout.projectId ?? only?.id ?? null, ...layout.tabs.map((tab) => tab.projectId)];
    return [...new Set(ids.filter((id) => id !== null && app.project(id) !== undefined))]
      .filter((id) => id !== null)
      .slice(0, MAX_PROJECTS);
  });
  const finders = places.map((projectId) => ({
    projectId,
    finder: new FileFinder(() => ({
      // Nothing of the files shows while nothing is typed in everything.
      projectId: looksIn('files') && !(empty && scope === 'all') ? projectId : null,
      rootPath: worktreeOf(projectId),
      text,
      ...(scope === 'files' ? { limit: SCOPE_ROWS } : {}),
    })),
  }));

  interface FoundFile {
    projectId: ProjectId;
    row: FileRow;
    /** Its folder, under its project where that is not the one in view. */
    place: string;
    line: number | null;
  }
  let files = $derived.by((): FoundFile[] => {
    if (!looksIn('files') || (empty && scope === 'all')) return [];
    return finders.flatMap(({ projectId, finder }, i) => {
      const name = i === 0 ? '' : (app.project(projectId)?.name ?? '');
      const line = finder.query.kind === 'files' ? finder.query.line : null;
      return finder.rows.map((row) => ({
        projectId,
        row,
        place: [name, row.folder].filter((part) => part !== '').join('/'),
        line,
      }));
    });
  });
  let shownFiles = $derived(files.slice(0, cap));
  let looking = $derived(
    looksIn('files') && (!empty || scope === 'files') && finders.some(({ finder }) => finder.looking),
  );
  /** Why the files of the project in view cannot be read. */
  let unread = $derived.by((): string | null => {
    const finder = finders[0]?.finder;
    if (!finder || !looksIn('files') || (empty && scope === 'all')) return null;
    return finder.trouble && t(finder.trouble);
  });
  let findInFiles = $derived(!empty && looksIn('files') && layout.projectId !== null);
  let filesGroup = $derived(shownFiles.length > 0 || unread !== null || looking);

  // ---- Commands and settings ----

  let commands = $derived.by(() => {
    if (!looksIn('commands')) return [];
    const rows = commandRows(shownCommands(), words, commandLabel);
    return empty && scope === 'all' ? rows.filter((row) => FIRST.includes(row.item.id)) : rows;
  });
  let shownCommandRows = $derived(commands.slice(0, cap));

  const sectionOf = (hit: SettingsHit) => t(entryOf(hit.section).label);
  // The rows the pages have now: the languages the manager reports (a local read), the cards of the
  // accounts and projects there are.
  void lsp.ensure();
  let index = $derived(
    settingsIndex({
      languages: lsp.overview?.languages.map((l) => l.id) ?? null,
      accounts: accounts.live.map(accountFacts),
      projects: app.projects.map((p) =>
        projectFacts(p, worktreeSetup.of(p.id), worktreeSetup.failed.has(p.id)),
      ),
    }),
  );
  let settings = $derived(
    !looksIn('settings') || (empty && scope === 'all')
      ? []
      : settingRows(index, words, (hit) => hitText(hit, t), sectionOf),
  );
  let shownSettings = $derived(settings.slice(0, cap));

  let nothing = $derived(
    !chatsGroup &&
      !filesGroup &&
      commands.length === 0 &&
      settings.length === 0 &&
      !(looksIn('chats') && messages.looking),
  );
  let nothingText = $derived.by(() => {
    if (!empty) return t('ui.nothingMatches');
    if (scope === 'files' && app.projects.length === 0) return t('shell.plus.noProjects');
    return scope === 'chats' ? t('shell.side.noChats') : t('ui.nothingMatches');
  });

  // ---- Opening ----

  const projectName = (chat: SessionListItem) => app.project(chat.session.projectId)?.name ?? '';

  function openChat({ session }: SessionListItem): void {
    ui.closeSearch();
    // Where an earlier pick asked for a message, this one asks for none.
    sessions.revealing = null;
    ui.openChat(session.id, session.projectId);
    onopened(layout.active.id);
  }

  function openMessage({ item, hit }: MessageRow): void {
    openChat(item);
    sessions.reveal(item.session.id, hit);
  }

  // A chat's row highlighted a moment, or pressed, reads the chat's stored events ahead (reads only):
  // what opens it then finds them read.
  const AHEAD_MS = 150;
  /** The chat of a row's value (`chat:<id>`, `message:<id>`); null: no chat's row. */
  const chatOfRow = (value: string | null | undefined): string | null =>
    /^(?:chat|message):(.+)$/u.exec(value ?? '')?.[1] ?? null;
  $effect(() => {
    const id = chatOfRow(control.active);
    if (id === null) return;
    const timer = setTimeout(() => sessions.readAhead(id), AHEAD_MS);
    return () => clearTimeout(timer);
  });
  function readOnPress(event: PointerEvent): void {
    const row = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-pick-row]') : null;
    const id = chatOfRow(row?.dataset.value);
    if (id !== null && event.button === 0) sessions.readAhead(id);
  }

  /** What was written, the words found in it apart. */
  const said = (hit: ChatHit): CutPart[] =>
    hit.parts.map((part) => ({
      text: plainPlace(part.text),
      class: part.hit ? 'font-medium text-fg' : undefined,
    }));

  /** A kept tab, at the line asked for; an HTML file without one is a page, offline. */
  function openFoundFile({ projectId, row, line }: FoundFile): void {
    ui.closeSearch();
    const target: TabTarget = { scope: { kind: 'project', id: projectId }, base: row.base, path: row.path };
    const tab = openFile(target, null, { line });
    if (tab !== null) onopened(tab);
  }

  function find(): void {
    const asked = text;
    ui.closeSearch();
    layout.openPanel('files', { find: asked });
  }

  function run(command: Command): void {
    const before = layout.active.id;
    ui.closeSearch();
    command.run();
    // One that brought another tab gives it the keys; the others put the focus where they want it.
    if (layout.active.id !== before) onopened(layout.active.id);
  }

  /** Tab and Shift+Tab go through the scopes; the focus stays in the field. */
  function onkeydown(event: KeyboardEvent): void {
    if (event.key !== 'Tab' || event.ctrlKey || event.altKey || event.metaKey) return;
    event.preventDefault();
    const at = SEARCH_SCOPES.indexOf(scope) + (event.shiftKey ? -1 : 1);
    ui.setSearchScope(SEARCH_SCOPES.at(at % SEARCH_SCOPES.length) ?? 'all');
  }
</script>

{#snippet facts(chat: SessionListItem)}
  {#if chat.session.archived}<span>{t('shell.search.archived')}</span>{/if}
  <CutText text={projectName(chat)} tip class="max-w-name" />
  <!-- Its account's letter on the row under the pointer or the keys, as in the side bar. At rest it
       is gone and keeps no room, so the facts end at the row's end; shown, it takes its room after
       them. The account is read out as words, seen or not. -->
  <span class="sr-only">{chat.profileLabel}</span>
  <span
    class="hidden [[data-pick-row]:hover_&]:contents [[data-pick-row][aria-selected=true]_&]:contents"
    data-search-account
  >
    <Tip text={chat.profileLabel} names>
      {#snippet children({ props: tip })}
        <AccountAvatar
          letter={accountLetter(chat.profileLabel)}
          color={chat.profileColor}
          {...signOf(accounts.view(chat.session.profileId))}
          size={16}
          {...tip}
          data-account-avatar={chat.session.profileId}
        />
      {/snippet}
    </Tip>
  </span>
{/snippet}

{#snippet state(chat: SessionListItem)}
  {@const mark = chatMark(chat, sessions.get(chat.session.id), ui.unseen.has(chat.session.id))}
  <!-- As the chat's tab has it: its icon, as every row here has its own, and its status (as its
       tile in the side bar says it) in the icon's place; no empty room at rest. -->
  {#if mark}
    <StateMark state={TILE_STATUS[mark]} label={markText(mark, chat, t, minute.now)} class="w-4" />
  {:else}
    <MessageSquare size={16} class="shrink-0" />
  {/if}
{/snippet}

{#snippet more(to: SearchScope)}
  <PickList.Item value="more:{to}" label={t('ui.showMore')} muted onselect={() => ui.setSearchScope(to)} />
{/snippet}

{#snippet turning()}<Spinner />{/snippet}

<PickList.Root
  bind:value={ui.search.query}
  label={t('shell.search.title')}
  {control}
  class="flex-1"
  {onkeydown}
  data-search-scope={scope}
>
  <PickList.Field placeholder={t('shell.search.placeholder')} size="bar" data-measure="search-field" />
  <!-- svelte-ignore a11y_no_static_element_interactions (the focus stays in the field) -->
  <div
    class="flex h-10 shrink-0 items-center px-glyph"
    onmousedown={(event) => event.preventDefault()}
    data-measure="search-scopes"
  >
    <Chips
      label={t('shell.search.scope')}
      items={scopes}
      value={scope}
      onchange={(next) => ui.setSearchScope(next)}
    />
    <span class="sr-only" aria-live="polite">{t(SCOPE_LABEL[scope])}</span>
  </div>
  <PickList.List max={null} inset onpointerdown={readOnPress}>
    {#if chatsGroup && chatsFirst}{@render chatGroup()}{/if}
    {#if nothing}<PickList.Empty text={nothingText} shown />{/if}
    {#if shownCommandRows.length > 0}
      <!-- With nothing typed, the first of them, with their keys: what to do next. -->
      <PickList.Group
        label={t(empty && scope === 'all' ? 'shell.search.suggested' : 'shell.search.commands')}
      >
        {#each shownCommandRows as { item, match } (item.id)}
          <PickList.Item
            value="command:{item.id}"
            icon={item.icon}
            label={commandLabel(item)}
            {match}
            onselect={() => run(item)}
          >
            {#snippet right()}
              {#if item.action}<Keys keys={keymap.caps(item.action)} size="sm" tone="muted" />{/if}
            {/snippet}
          </PickList.Item>
        {/each}
        {#if scope === 'all' && commands.length > shownCommandRows.length}{@render more('commands')}{/if}
      </PickList.Group>
    {/if}
    {#if shownSettings.length > 0}
      <PickList.Group label={t('shell.search.settings')}>
        {#each shownSettings as { item, match } (`${item.section}/${item.row ?? ''}`)}
          <PickList.Item
            value={`setting:${item.section}/${item.row ?? ''}`}
            icon={SETTINGS_ICONS[item.section]}
            label={hitText(item, t)}
            {match}
            onselect={() => ui.openSettings(item.section, item.row ? { row: item.row } : null)}
          >
            {#snippet right()}{#if item.row}<span>
                  {item.place ? t(item.place) : sectionOf(item)}
                </span>{/if}{/snippet}
          </PickList.Item>
        {/each}
        {#if scope === 'all' && settings.length > shownSettings.length}{@render more('settings')}{/if}
      </PickList.Group>
    {/if}
    {#if chatsGroup && !chatsFirst}{@render chatGroup()}{/if}
    {#if filesGroup || findInFiles}{@render filesRows()}{/if}
  </PickList.List>
</PickList.Root>

{#snippet chatGroup()}
  <PickList.Group label={t('shell.search.chats')} right={messages.slow ? turning : undefined}>
    {#if !app.chatsRead}
      {#if app.loading}
        <PickList.Loading />
      {:else}
        <PickList.Failed value="retry:chats" text={t('inbox.failed')} onretry={() => void readAgain()} />
      {/if}
    {/if}
    {#each shownTitled as { item, match, hit } (item.session.id)}
      {#if hit}
        <PickList.Item
          value="chat:{item.session.id}"
          label={chatTitle(item)}
          {match}
          sub={said(hit)}
          onselect={() => openMessage({ item, hit })}
        >
          {#snippet leading()}{@render state(item)}{/snippet}
          {#snippet right()}{@render facts(item)}{/snippet}
        </PickList.Item>
      {:else}
        <PickList.Item
          value="chat:{item.session.id}"
          label={chatTitle(item)}
          {match}
          onselect={() => openChat(item)}
        >
          {#snippet leading()}{@render state(item)}{/snippet}
          {#snippet right()}{@render facts(item)}{/snippet}
        </PickList.Item>
      {/if}
    {/each}
    {#each shownWritten as row (row.item.session.id)}
      <PickList.Item
        value="message:{row.item.session.id}"
        label={chatTitle(row.item)}
        sub={said(row.hit)}
        onselect={() => openMessage(row)}
      >
        {#snippet leading()}{@render state(row.item)}{/snippet}
        {#snippet right()}{@render facts(row.item)}{/snippet}
      </PickList.Item>
    {/each}
    {#if messages.failed}
      <PickList.Failed
        value="retry:messages"
        text={t('shell.search.messagesFailed')}
        onretry={() => messages.retry()}
      />
    {/if}
    {#if moreChats}{@render more('chats')}{/if}
  </PickList.Group>
{/snippet}

{#snippet filesRows()}
  <PickList.Group label={t('shell.search.files')} right={looking ? turning : undefined}>
    {#if unread !== null}
      <PickList.Failed
        value="retry:files"
        text={unread}
        onretry={() => finders.forEach(({ finder }) => finder.retry())}
      />
    {/if}
    {#each shownFiles as file (`${file.row.base}|${file.row.path}`)}
      <PickList.Item
        value={`file:${file.row.base}|${file.row.path}`}
        file={{ name: file.row.name }}
        label={file.row.name}
        match={file.row.match}
        path={file.place || undefined}
        onselect={() => openFoundFile(file)}
      />
    {/each}
    {#if scope === 'all' && files.length > shownFiles.length}{@render more('files')}{/if}
    {#if findInFiles}
      <PickList.Item
        value="find"
        icon={FileSearch}
        label={t('shell.search.findInFiles', { text: plainTitle(text) })}
        onselect={find}
      />
    {/if}
  </PickList.Group>
{/snippet}
