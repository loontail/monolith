<script lang="ts">
  // The Context panel of the chat of the first tab: a home that says how full the context is, what
  // is in it by size and what needs the user, with Loaded, Log and Session at its foot. Each page
  // goes back with "‹" at its top or Esc; the focus goes to what opened it (the foot's button, or the
  // home's row that showed a thing of Loaded) and the home stands where it was scrolled. The open
  // groups stay with the window (`layout.context`), the page while the panel is open: an open of the
  // panel shows its home. `ui.openContext(page, item)` opens a page, or the item's page, group and
  // item. While it shows, `ContextReads` is the one thing that asks the chat's CLI for anything.
  import { tick, untrack } from 'svelte';
  import { EmptyState, LoadingState, PanelBody } from '$lib/components/ui';
  import { parentOf, type ContextPage } from '$lib/context/pages';
  import { trackContextReads } from '$lib/context/reads.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { layout } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import type { PanelContext } from '../shell/registry';
  import ContextHome from './ContextHome.svelte';
  import LoadedPage from './LoadedPage.svelte';
  import { loadedView } from './loaded.svelte';
  import LogPage from './LogPage.svelte';
  import { showDetail } from './refocus';
  import SessionPage from './SessionPage.svelte';

  let { context }: { context: PanelContext } = $props();
  const t = i18n.t;

  let session = $derived(context.chat ? context.session : null);
  let page = $derived(layout.context.page);
  let body: HTMLElement | null = $state(null);

  const reads = trackContextReads(() => ({ session, chat: context.chat, open: true, page }));
  // One set of what the chat loaded for every page; read only while a session shows.
  const loaded = loadedView(() => session as LiveSession);

  /** Where each page was scrolled when another one opened over it. */
  const scrolled: Partial<Record<ContextPage, number>> = {};
  /** The home's row or button (`data-reveals`) that showed a thing of Loaded: it takes the focus back. */
  let revealed: string | null = null;

  /** Opens a page over this one: it starts at its top, the focus on its "‹". */
  async function open(next: ContextPage): Promise<void> {
    if (body) scrolled[page] = body.scrollTop;
    revealed = null;
    layout.setContext({ page: next });
    await tick();
    if (body) body.scrollTop = 0;
    body?.querySelector<HTMLElement>('[data-context-back]')?.focus({ preventScroll: true });
  }

  /** Back to the page that opened this one, where it was scrolled, the focus on what opened it. */
  async function back(): Promise<void> {
    const from = page;
    const to = parentOf(from);
    if (to === null) return;
    const shown = revealed;
    revealed = null;
    layout.setContext({ page: to });
    await tick();
    if (body) body.scrollTop = scrolled[to] ?? 0;
    const row =
      (shown === null ? null : body?.querySelector<HTMLElement>(`[data-reveals="${CSS.escape(shown)}"]`)) ??
      body?.querySelector<HTMLElement>(`[data-opens="${CSS.escape(from)}"]`);
    if (row) row.focus({ preventScroll: true });
    else body?.querySelector<HTMLElement>('[data-context-back]')?.focus({ preventScroll: true });
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || event.defaultPrevented || page === 'home') return;
    event.preventDefault();
    event.stopPropagation();
    void back();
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
      layout.setContext({ page: 'session' });
      return;
    }
    const kind = item.split(':')[0] ?? '';
    const group = kind === 'group' ? item.slice('group:'.length) : GROUP[kind];
    if (!group) return;
    if (page !== 'loaded') {
      scrolled[page] = body?.scrollTop ?? 0;
      const now = document.activeElement;
      const from = now instanceof HTMLElement && body?.contains(now) ? now.closest('[data-reveals]') : null;
      revealed = from?.getAttribute('data-reveals') ?? null;
    }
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

{#if !context.chat}
  <EmptyState text={t('shell.panel.noChat')} />
{:else}
  <PanelBody bind:ref={body} {onkeydown} data-context-page={page}>
    {#if !session}
      <LoadingState scale="row" text={t('ctx.reading')} />
    {:else if page === 'loaded'}
      <LoadedPage {session} chat={context.chat} {reads} {loaded} onback={() => void back()} />
    {:else if page === 'log'}
      <LogPage {session} scroller={body} onback={() => void back()} />
    {:else if page === 'session'}
      <SessionPage {session} chat={context.chat} onback={() => void back()} />
    {:else}
      <ContextHome {session} {loaded} {reads} onopen={(next) => void open(next)} onreveal={revealHere} />
    {/if}
  </PanelBody>
{/if}
