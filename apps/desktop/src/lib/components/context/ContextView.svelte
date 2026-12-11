<script lang="ts">
  // The Context panel of the chat of the first tab: its home, Overview, says how full the context
  // is, what is in it by size and what needs the user; Loaded, Log and Session are its other pages,
  // picked in the menu its header names the page with (ContextPageMenu). Esc on a page goes home,
  // where it was scrolled, the focus on the home's row that showed a thing of Loaded or on the page
  // menu (nav.ts). The open groups stay with the window (`layout.context`), the page while the panel
  // is open: an open of the panel shows its home. `ui.openContext(page, item)` opens a page, or the
  // item's page, group and item. While it shows, `ContextReads` is the one thing that asks the
  // chat's CLI for anything. Another chat leaves the panel of the one that shows until its events
  // are read, as the chat's column does.
  import { tick, untrack } from 'svelte';
  import { EmptyState, LoadingState, PanelBody, scrollEdge, Steady } from '@monolith/design-system';
  import { trackContextReads } from '$lib/context/reads.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { layout, sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { ShownChat } from '../chat/shown.svelte';
  import type { PanelContext } from '../shell/registry';
  import ContextHome from './ContextHome.svelte';
  import LoadedPage from './LoadedPage.svelte';
  import { loadedView } from './loaded.svelte';
  import LogFilter from './LogFilter.svelte';
  import LogPage, { type LogFilter as Shown } from './LogPage.svelte';
  import { attachContextBody, goHome, noteReveal, showContextPage } from './nav';
  import { showDetail } from './refocus';
  import SessionPage from './SessionPage.svelte';

  let { context }: { context: PanelContext } = $props();
  const t = i18n.t;

  const shown = new ShownChat(() => context.chat);
  let chat = $derived(shown.value.chat);
  let session = $derived.by(() => {
    if (!chat) return null;
    const id = chat.session.id;
    return id === context.chat?.session.id ? context.session : (sessions.get(id) ?? null);
  });
  let page = $derived(layout.context.page);
  let body: HTMLElement | null = $state(null);
  // The Log has a head of its own under the panel's, its filter (LogFilter): there the body is a
  // pane of its own (`data-pane`), and what scrolls passes under the filter's band, not under the
  // panel's head, and ends on its line. Everywhere else it runs on under the panel's head.
  let log = $derived(page === 'log' && session !== null);
  /** Px, the Log's band as drawn. */
  let band = $state(0);
  /** The Log's filter: every line again each time the Log shows. */
  let filter = $state<Shown>('all');
  $effect.pre(() => {
    if (!log) filter = 'all';
  });
  // The pane a scroll marks is the closest one when the body attaches (scrollEdge), so it attaches
  // again when the Log's own comes or goes.
  $effect(() => {
    void log;
    if (body) return scrollEdge(body);
  });

  const reads = trackContextReads(() => ({ session, chat, open: true, page }));
  // One set of what the chat loaded for every page; read only while a session shows.
  const loaded = loadedView(() => session as LiveSession);

  $effect(() => {
    if (body) return attachContextBody(body);
  });

  function onkeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || event.defaultPrevented || page === 'home') return;
    event.preventDefault();
    event.stopPropagation();
    void goHome();
  }

  /** The group of Loaded an item is in. */
  const GROUP: Readonly<Record<string, string>> = {
    server: 'mcp',
    skill: 'skills',
    hook: 'hooks',
    plugin: 'plugins',
    problem: 'hooks',
  };

  /**
   * Opens an item of Loaded (or the Session page): its group opens, its detail too; `group:<id>`
   * opens the group alone, in view, with the focus on its name.
   */
  async function reveal(s: LiveSession, item: string): Promise<void> {
    if (item === 'session' || item.startsWith('session:')) {
      await showContextPage('session');
      return;
    }
    const kind = item.split(':')[0] ?? '';
    const group = kind === 'group' ? item.slice('group:'.length) : GROUP[kind];
    if (!group) return;
    noteReveal();
    layout.setContext({
      page: 'loaded',
      open: layout.context.open.includes(group) ? layout.context.open : [...layout.context.open, group],
    });
    if (kind === 'group') {
      await tick();
      const card = body?.querySelector<HTMLElement>(`[data-group="${CSS.escape(group)}"]`);
      card?.scrollIntoView({ block: 'nearest' });
      card?.querySelector<HTMLElement>('[aria-expanded]')?.focus({ preventScroll: true });
      return;
    }
    if (kind === 'problem') {
      await tick();
      const problem = body?.querySelector<HTMLElement>('[data-problem]');
      problem?.scrollIntoView({ block: 'nearest' });
      return;
    }
    s.parts.context.openItem = item;
    await tick();
    // A skill past the first ones stands behind "Show all".
    if (group === 'skills' && !body?.querySelector(`[data-item="${CSS.escape(item)}"]`))
      s.parts.context.showAll = true;
    await showDetail(item);
    body?.querySelector<HTMLElement>(`[data-item="${CSS.escape(item)}"]`)?.focus({ preventScroll: true });
  }

  const revealHere = (item: string): void => {
    if (session) void reveal(session, item);
  };

  $effect(() => {
    const focus = layout.panelFocus('context');
    const s = session;
    if (!focus || !s) return;
    untrack(() => {
      layout.takePanelFocus('context');
      if (focus.item) void reveal(s, focus.item);
    });
  });
</script>

<Steady of={shown} scale="panel">
  {#snippet children({ chat })}
    {#if !chat}
      <!-- Under the panel's glass head, as its pages stand. -->
      <div class="pt-(--head-room)"><EmptyState text={t('shell.panel.noChat')} /></div>
    {:else}
      <!-- svelte-ignore a11y_no_static_element_interactions (Esc of whatever is inside) -->
      <div
        class={['flex min-h-0 flex-1 flex-col', log && 'pt-bar']}
        style:--head-room={log ? `${band}px` : undefined}
        data-pane={log || undefined}
        data-head-on={log || undefined}
        {onkeydown}
      >
        {#if log}<LogFilter bind:value={filter} bind:height={band} />{/if}
        <!-- Loaded's groups are sections; Session and Log are each one list that is the page. -->
        <PanelBody
          bind:ref={body}
          sections={page === 'loaded'}
          class={log ? '-mt-(--head-room)' : undefined}
          data-context-page={page}
        >
          {#if !session}
            <LoadingState />
          {:else if page === 'loaded'}
            <LoadedPage {session} {chat} {reads} {loaded} />
          {:else if page === 'log'}
            <LogPage {session} scroller={body} {filter} />
          {:else if page === 'session'}
            <SessionPage {session} {chat} />
          {:else}
            <ContextHome {session} {loaded} {reads} onreveal={revealHere} />
          {/if}
        </PanelBody>
      </div>
    {/if}
  {/snippet}
</Steady>
