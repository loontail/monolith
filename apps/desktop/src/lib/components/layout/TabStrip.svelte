<script lang="ts">
  // The title bar's tabs (W3-13 phase B, docs/design/ide-layout.md §2, §3): the project's
  // tab set, chats first, then files, diffs and repo views. Compact (§3.2): 28 px tabs,
  // 12 px text, a white 6.5% surface for the active tab, the × only on the active tab and on
  // hover. A preview tab is italic until kept (a double click). Tabs that do not fit go into
  // "+N". Drag a tab to move it; a middle click closes it; a right click opens its menu.
  // Every tab is role="tab": Tauri's drag script never starts a window drag on one.
  // W3-14: a file tab with unsaved edits shows a 6 px dot in place of its × (the × comes
  // back on hover), and a file a chat edited carries the bot mark.
  import Bot from '@lucide/svelte/icons/bot';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import Eye from '@lucide/svelte/icons/eye';
  import FileCode from '@lucide/svelte/icons/file-code';
  import GitCompare from '@lucide/svelte/icons/git-compare';
  import GitGraph from '@lucide/svelte/icons/git-graph';
  import GitPullRequestArrow from '@lucide/svelte/icons/git-pull-request-arrow';
  import Globe from '@lucide/svelte/icons/globe';
  import MessageSquare from '@lucide/svelte/icons/message-square';
  import X from '@lucide/svelte/icons/x';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { identityColor } from '$lib/identity';
  import { i18n } from '$lib/i18n/index.svelte';
  import { closable, type TabKind, type TabRef } from '$lib/layout/tabs';
  import { accounts, app, browser, layout, sessions, ui } from '$lib/stores';
  import { cn } from '$lib/utils';
  import { joinPath, normPath } from '$lib/workspace/agents';
  import { files } from '$lib/workspace/files';
  import ChatTab from './ChatTab.svelte';

  const t = i18n.t;
  const ICONS: Readonly<Record<Exclude<TabKind, 'chat'>, typeof FileCode>> = {
    file: FileCode,
    preview: Eye,
    diff: GitCompare,
    review: GitPullRequestArrow,
    gitRepo: GitGraph,
    browser: Globe,
  };

  let set = $derived(layout.set);
  /** The files of this project a chat edited (the bot mark). */
  let edited = $derived(files.edited(layout.key));
  const editedOf = (tab: TabRef) =>
    tab.kind === 'file' && tab.target
      ? edited.get(normPath(joinPath(tab.target.base, tab.target.path)))
      : undefined;
  let strip: HTMLElement | undefined = $state();
  /** Tabs not fully in view (they are listed in "+N"). */
  let hidden = $state<string[]>([]);

  // Which tabs the strip clips: they go into the "+N" menu.
  $effect(() => {
    const root = strip;
    void set.tabs.length;
    if (!root) return;
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- the observer's own bookkeeping
    const seen = new Map<string, boolean>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset.tabId;
          if (id) seen.set(id, entry.intersectionRatio > 0.98);
        }
        hidden = set.tabs.map((tab) => tab.id).filter((id) => seen.get(id) === false);
      },
      { root, threshold: [0, 0.98, 1] },
    );
    for (const el of root.querySelectorAll<HTMLElement>('[data-tab-id]')) observer.observe(el);
    return () => observer.disconnect();
  });

  // The active tab scrolls into view.
  $effect(() => {
    const id = set.active;
    strip
      ?.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(id)}"]`)
      ?.scrollIntoView({ inline: 'nearest' });
  });

  /** Activates a tab; a chat tab also becomes the sidebar's chat. */
  function select(tab: TabRef): void {
    layout.activate(tab.id);
    if (tab.kind !== 'chat') return;
    const chatId = layout.chatOf(tab);
    const chat = chatId ? app.chat(chatId) : undefined;
    if (chat) ui.openChat(chat.session.id, chat.session.projectId);
    else ui.chatId = null;
  }

  /** A browser tab's own title, or its file's name (W4-08b). */
  const browserTitle = (tab: TabRef) => tab.title || browser.title(tab.id) || t('browser.newTab');
  /** The account a browser tab browses as: its colour marks the icon. */
  const browsesAs = (tab: TabRef) => {
    const identity = browser.page(tab.id)?.identity;
    return identity?.kind === 'account' ? accounts.view(identity.id)?.profile : undefined;
  };

  function titleOf(tab: TabRef): string {
    if (tab.kind === 'browser') return browserTitle(tab);
    if (tab.kind !== 'chat') return tab.title;
    const id = layout.chatOf(tab);
    return id ? (sessions.get(id)?.title ?? app.chat(id)?.session.title ?? '') : t('layout.chatTab.home');
  }

  // The right-click menu of a file, diff or repo tab, anchored at it.
  let menuFor = $state<TabRef | null>(null);
  let menuAnchor = $state<HTMLElement | null>(null);
  let menuOpen = $state(false);

  function openMenu(tab: TabRef, element: HTMLElement): void {
    menuFor = tab;
    menuAnchor = element;
    menuOpen = true;
  }

  async function copyPath(tab: TabRef): Promise<void> {
    if (!tab.target) return;
    const sep = tab.target.base.endsWith('\\') ? '' : '\\';
    const path = tab.target.path
      ? `${tab.target.base}${sep}${tab.target.path.replaceAll('/', '\\')}`
      : tab.target.base;
    try {
      await navigator.clipboard.writeText(path);
    } catch {
      // No clipboard (tests, a denied permission): nothing to do.
    }
  }

  // Moving a tab: a press that travels 6 px starts it; the tab lands where the pointer is.
  let drag: { id: string; x: number; moved: boolean } | null = null;

  function onpointerdown(event: PointerEvent, tab: TabRef): void {
    if (event.button !== 0 || !closable(tab.id)) return;
    drag = { id: tab.id, x: event.clientX, moved: false };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  function onpointermove(event: PointerEvent): void {
    if (!drag) return;
    if (!drag.moved && Math.abs(event.clientX - drag.x) < 6) return;
    drag.moved = true;
    const over = document
      .elementsFromPoint(event.clientX, event.clientY)
      .map((el) => (el as HTMLElement).closest<HTMLElement>('[data-tab-id]'))
      .find((el) => el && el.dataset.tabId !== drag?.id);
    const id = over?.dataset.tabId;
    if (!id) return;
    const index = set.tabs.findIndex((tab) => tab.id === id);
    if (index >= 0) layout.move(drag.id, index);
  }

  function onpointerup(event: PointerEvent): void {
    if (drag?.moved) event.preventDefault();
    drag = null;
  }

  function onwheel(event: WheelEvent): void {
    if (!strip || Math.abs(event.deltaY) < Math.abs(event.deltaX)) return;
    strip.scrollLeft += event.deltaY;
  }
</script>

<div
  bind:this={strip}
  role="tablist"
  aria-label={t('layout.tabs')}
  class="flex min-w-0 shrink items-center gap-0.5 overflow-hidden"
  {onwheel}
  data-tab-strip
>
  {#each set.tabs as tab, i (tab.id)}
    {@const active = tab.id === set.active}
    {#if i > 0 && tab.kind !== 'chat' && set.tabs[i - 1]?.kind === 'chat'}
      <span class="mx-1 h-3.5 w-px shrink-0 bg-line-strong" aria-hidden="true"></span>
    {/if}
    {#if tab.kind === 'chat'}
      {@const chatId = layout.chatOf(tab)}
      <ChatTab
        {tab}
        chat={chatId ? app.chat(chatId) : undefined}
        session={chatId ? sessions.get(chatId) : undefined}
        {active}
        alone={set.tabs.length === 1}
        onactivate={() => select(tab)}
      />
    {:else}
      {@const Icon = ICONS[tab.kind]}
      {@const dirty = files.isDirty(tab.id)}
      {@const by = editedOf(tab)}
      {@const page = tab.kind === 'browser' ? browser.page(tab.id) : undefined}
      {@const profile = page ? browsesAs(tab) : undefined}
      {@const title = tab.kind === 'browser' ? browserTitle(tab) : tab.title}
      <div
        role="tab"
        tabindex={active ? 0 : -1}
        aria-selected={active}
        title={tab.target
          ? `${tab.target.path || tab.target.base}${tab.preview ? ` · ${t('layout.tab.preview')}` : ''}`
          : page
            ? `${title} · ${profile?.label ?? t('browser.identity.clean')}`
            : title}
        class={cn(
          'group/tab flex h-7 max-w-[180px] min-w-[88px] shrink-[0.3] items-center gap-1.5 rounded-xs pr-1 pl-2 text-caption whitespace-nowrap text-muted focus-inset hover:bg-hover hover:text-nav',
          active && 'bg-selected text-fg hover:bg-selected hover:text-fg',
        )}
        data-center-tab={tab.kind}
        data-tab-id={tab.id}
        onclick={() => select(tab)}
        ondblclick={() => layout.keep(tab.id)}
        onkeydown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            select(tab);
          } else if ((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') {
            e.preventDefault();
            openMenu(tab, e.currentTarget as HTMLElement);
          }
        }}
        onauxclick={(e) => {
          if (e.button === 1) {
            e.preventDefault();
            layout.close(tab.id);
          }
        }}
        oncontextmenu={(e) => {
          e.preventDefault();
          openMenu(tab, e.currentTarget as HTMLElement);
        }}
        onpointerdown={(e) => onpointerdown(e, tab)}
        {onpointermove}
        {onpointerup}
        onpointercancel={onpointerup}
      >
        {#if by}
          <span class="shrink-0" title={t('editor.editedBy', { chat: by.title })} data-tab-edited>
            <Bot class="size-3 text-muted" />
          </span>
        {:else if page}
          <!-- The site's icon, the account's colour, and a dot while the page asks something. -->
          <span class="relative size-3 shrink-0" data-tab-browser={page.tab === null ? 'idle' : 'open'}>
            {#if page.icon}
              <img src={page.icon} alt="" class="size-3 rounded-xs" draggable="false" />
            {:else}
              <Icon class="size-3 text-faint" />
            {/if}
            {#if browser.asked(page).length > 0}
              <span class="absolute -top-0.5 -right-0.5 size-1.5 rounded-full dot-attention" data-tab-asks
              ></span>
            {:else if profile}
              <span
                class="absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full ring-1 ring-ground"
                style:background={identityColor(profile.color)}
                data-tab-identity={profile.id}
              ></span>
            {/if}
          </span>
        {:else}
          <Icon class="size-3 shrink-0 text-faint" />
        {/if}
        <span
          class={cn(
            'min-w-0 truncate',
            tab.preview && 'pr-0.5 italic',
            tab.kind === 'gitRepo' && 'shrink-[8]',
          )}
        >
          {title}
        </span>
        {#if tab.kind === 'diff'}
          <span class="shrink-0 text-caption text-faint">{t('layout.kind.diff').toLowerCase()}</span>
        {:else if tab.kind === 'gitRepo' && tab.target}
          <!-- W4-04: "Git" with the repository's folder name as the faint hint; in a narrow tab the
               mark says Git and the name stays. -->
          <span class="max-w-[120px] min-w-0 truncate text-caption text-faint">
            {tab.target.base.split(/[\\/]/u).pop()}
          </span>
        {/if}
        <button
          type="button"
          aria-label={dirty
            ? `${t('layout.tab.closeNamed', { name: title })} (${t('layout.tab.unsaved')})`
            : t('layout.tab.closeNamed', { name: title })}
          class={cn(
            'group/close relative grid size-4 shrink-0 place-items-center rounded-xs text-faint hover:bg-hover hover:text-fg focus-visible:opacity-100',
            !active && !dirty && 'opacity-0 group-hover/tab:opacity-100',
          )}
          data-tab-dirty={dirty || undefined}
          onpointerdown={(e) => e.stopPropagation()}
          onclick={(e) => {
            e.stopPropagation();
            layout.close(tab.id);
          }}
        >
          {#if dirty}
            <span class="size-1.5 rounded-full bg-fg/80 group-hover/tab:hidden" aria-hidden="true"></span>
            <X class="hidden size-3 group-hover/tab:block" />
          {:else}
            <X class="size-3" />
          {/if}
        </button>
      </div>
    {/if}
  {/each}
</div>

{#if hidden.length > 0}
  <DropdownMenu.Root>
    <DropdownMenu.Trigger>
      {#snippet child({ props })}
        <button
          type="button"
          {...props}
          class="ml-0.5 flex h-6 shrink-0 items-center gap-0.5 rounded-sm px-1.5 text-caption text-muted hover:bg-hover hover:text-fg"
          aria-label={t('layout.tab.more', { count: hidden.length })}
          data-tab-overflow
        >
          +{hidden.length}<ChevronDown class="size-3" />
        </button>
      {/snippet}
    </DropdownMenu.Trigger>
    <DropdownMenu.Content align="start" class="w-64">
      {#each set.tabs.filter((tab) => hidden.includes(tab.id)) as tab (tab.id)}
        {@const Icon = tab.kind === 'chat' ? MessageSquare : ICONS[tab.kind]}
        <DropdownMenu.Item onSelect={() => select(tab)}>
          <Icon /><span class={cn('truncate', tab.preview && 'italic')}>{titleOf(tab)}</span>
        </DropdownMenu.Item>
      {/each}
    </DropdownMenu.Content>
  </DropdownMenu.Root>
{/if}

<DropdownMenu.Root bind:open={menuOpen}>
  <DropdownMenu.Content customAnchor={menuAnchor} align="start" class="w-56">
    {#if menuFor}
      {@const tab = menuFor}
      <DropdownMenu.Item onSelect={() => layout.close(tab.id)}>{t('layout.tab.close')}</DropdownMenu.Item>
      <DropdownMenu.Item onSelect={() => layout.closeOthers(tab.id)}>
        {t('layout.tab.closeOthers')}
      </DropdownMenu.Item>
      <DropdownMenu.Item onSelect={() => layout.closeToRight(tab.id)}>
        {t('layout.tab.closeRight')}
      </DropdownMenu.Item>
      {#if tab.preview}
        <DropdownMenu.Item onSelect={() => layout.keep(tab.id)}>{t('layout.tab.keep')}</DropdownMenu.Item>
      {/if}
      {#if tab.target}
        <DropdownMenu.Separator />
        <DropdownMenu.Item onSelect={() => void copyPath(tab)}>{t('layout.tab.copyPath')}</DropdownMenu.Item>
      {/if}
      {#if files.dirtyDocs().length > 0}
        <DropdownMenu.Separator />
        <DropdownMenu.Item onSelect={() => void files.saveAll()}>{t('editor.saveAll')}</DropdownMenu.Item>
      {/if}
    {/if}
  </DropdownMenu.Content>
</DropdownMenu.Root>
