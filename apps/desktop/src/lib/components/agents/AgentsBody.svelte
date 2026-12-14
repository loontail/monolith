<script lang="ts">
  // The Agents panel of one chat: its list, or the view of one agent, workflow, command or schedule
  // (ui.agentKey). The view keeps its agent while other panels open and close; an agent that is gone
  // returns to the list. The finished workflows whose phases the list shows stay so while the panel
  // lives. "Started agents" in the chat points its agents out for 1.2 s. Steps open their files as
  // the chat's own rows do.
  import { tick, untrack } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import { agentsView } from '$lib/agents/model';
  import { ErrorState, LoadingState } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { app, sessions, ui } from '$lib/stores';
  import { mediaViewer } from '../chat/mediaViewer.svelte';
  import { provideChatPaths } from '../chat/paths';
  import { provideRowSources } from '../chat/rows/sources';
  import AgentList from './AgentList.svelte';
  import AgentView from './AgentView.svelte';
  import CommandView from './CommandView.svelte';
  import ScheduleView from './ScheduleView.svelte';

  let { chat }: { chat: SessionListItem } = $props();
  const t = i18n.t;
  // The panel mounts this anew for another chat.
  const id = untrack(() => chat.session.id);

  let session = $derived(sessions.get(id));
  provideRowSources(() => session);
  const pathMenu = provideChatPaths(id);
  let cwd = $derived(session?.init?.cwd ?? app.project(chat.session.projectId)?.path ?? null);

  // A picture clicked here shows over the chat's column while the chat is on screen; else (the panel
  // beside a file or a document) over the window. It loads with the first picture clicked.
  $effect(() => mediaViewer.host(id, 'panel'));
  let mediaHere = $derived(mediaViewer.placeOf(id) === 'panel');
  let mediaUsed = $state(false);
  $effect(() => {
    if (mediaHere && mediaViewer.keyIn(id) !== null) mediaUsed = true;
  });

  // The panel can show before the chat did: its events are read the same way.
  $effect(() => {
    void sessions.open(id);
  });

  let view = $derived(session ? agentsView(session) : null);
  // As the chat's own view: what it has is shown; only a chat with nothing yet is read or failed.
  let empty = $derived(!session || (!session.loaded && session.timeline.items.length === 0));
  let failed = $derived(empty ? (session?.attachError ?? null) : null);
  let loading = $derived(empty && !failed);

  // Another chat's agent is not this one's.
  if (untrack(() => ui.agentKey && ui.agentKey.chatId !== id)) ui.showAgent(id, null);

  let open = $derived.by(() => {
    const key = ui.agentKey;
    if (!view || !key || key.chatId !== id) return null;
    return view.find(key.key) ?? null;
  });

  let root: HTMLElement | undefined = $state();
  /** The row a view was opened from: the focus goes back to it. */
  let came: string | null = null;

  // An item that is gone (a schedule cancelled, a chat cleared, another process) goes back to the
  // list; the focus it had goes with it. Before the DOM changes, while its view still holds it.
  $effect.pre(() => {
    const key = ui.agentKey;
    if (!key || key.chatId !== id || empty || !view || open) return;
    untrack(() => {
      const had = !!root?.contains(document.activeElement);
      ui.showAgent(id, null);
      if (had) void tick().then(focusList);
    });
  });

  /** Finished workflows whose phases the list shows. */
  const unfolded = new SvelteSet<string>();
  function fold(key: string, open: boolean): void {
    if (open) unfolded.add(key);
    else unfolded.delete(key);
  }

  async function show(key: string): Promise<void> {
    came = key;
    ui.showAgent(id, key);
    await tick();
    root?.querySelector<HTMLElement>('[data-agents-back]')?.focus({ preventScroll: true });
  }

  async function back(): Promise<void> {
    ui.showAgent(id, null);
    await tick();
    focusList();
  }

  /** The row the view was opened from, else the first. */
  function focusList(): void {
    const row = came ? root?.querySelector<HTMLElement>(`[data-agent-row="${CSS.escape(came)}"]`) : null;
    (row ?? root?.querySelector<HTMLElement>('[data-agent-row]'))?.focus({ preventScroll: false });
  }

  // "Started agents" with several: the list scrolls to the first and paints them for a moment.
  let marked = $state<ReadonlySet<string>>(new Set());
  $effect(() => {
    const asked = ui.agentsAsked;
    if (!asked || asked.chatId !== id) return;
    untrack(() => {
      const known = view;
      if (!known) return;
      ui.agentsAsked = null;
      marked = new Set(asked.keys.flatMap((key) => known.find(key)?.key ?? []));
      void tick().then(() =>
        root?.querySelector('[data-agent-row][aria-current="true"]')?.scrollIntoView({ block: 'nearest' }),
      );
    });
  });
  $effect(() => {
    if (marked.size === 0) return;
    const timer = setTimeout(() => (marked = new Set()), 1200);
    return () => clearTimeout(timer);
  });
</script>

<div bind:this={root} class="flex min-h-0 flex-1 flex-col" data-agents={id}>
  {#if failed}
    <!-- Under the panel's glass head, as its list stands. -->
    <div class="pt-(--head-room)">
      <ErrorState
        title={t('agents.failed')}
        text={failed.message}
        actions={[{ label: t('ui.tryAgain'), onclick: () => void sessions.reload(id) }]}
        data-agents-state="error"
      />
    </div>
  {:else if loading || !view || !session}
    <LoadingState data-agents-state="loading" />
  {:else if open?.type === 'agent'}
    <!-- Another agent's view is its own: what it shows of its feed, what is open in it. -->
    {#key open.key}
      <AgentView node={open} {view} {session} {cwd} onback={back} onopen={show} />
    {/key}
  {:else if open?.type === 'command'}
    <CommandView node={open} {session} onback={back} onopen={show} />
  {:else if open?.type === 'schedule'}
    <ScheduleView node={open} {session} onback={back} onopen={show} />
  {:else}
    <AgentList {view} {marked} {unfolded} onfold={fold} onopen={show} />
  {/if}
</div>
{#if mediaUsed && session}
  {#await import('../chat/ChatMedia.svelte') then m}
    <m.default chatId={id} timeline={session.timeline} visible={mediaHere} scope="window" />
  {/await}
{/if}
{#if pathMenu.used}
  <!-- The path menu loads the first time it opens. -->
  {#await import('../chat/PathMenu.svelte') then m}
    <m.default menu={pathMenu} sessionId={id} {cwd} />
  {/await}
{/if}
