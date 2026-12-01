<script lang="ts">
  // The conversation: its turns as rows in a centred column (the user's message, the line of the
  // turn's work with, opened, its thoughts and steps on their own line, the answer; chat/turns.ts),
  // windowed, above them the history a branch continues. At the end the view follows; away from it
  // nothing that is read moves: a turn that ends meanwhile folds once the view is back at the end.
  import { onDestroy, tick, untrack } from 'svelte';
  import { elicitationPayload } from '$lib/cards/model';
  import { estimateRow } from '$lib/chat/estimate';
  import type { LineAction } from '$lib/chat/failure';
  import { branchPoint, lineageRows, provisionalLink } from '$lib/chat/lineage';
  import { liveState, movable } from '$lib/chat/live';
  import { modelLabel } from '$lib/chat/models';
  import { revealKey, showHit } from '$lib/chat/reveal';
  import { TurnRows } from '$lib/chat/turnCache.svelte';
  import {
    foldKey,
    openKey,
    rowOf,
    shownKey,
    SPACE_PX,
    splitTurns,
    viewRows,
    type ViewRow,
    type WorkData,
  } from '$lib/chat/turns';
  import type { TextItem } from '$lib/chat/timeline.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { accounts, app, chatTitle, continuing, layout, lineage, sessions, ui } from '$lib/stores';
  import { forkAndFocus } from './focus';
  import { chipView } from '$lib/stores/options.svelte';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import AnswerMessage from './rows/AnswerMessage.svelte';
  import CallStep from './rows/CallStep.svelte';
  import ChatDivider from './rows/ChatDivider.svelte';
  import InjectedMessage from './rows/InjectedMessage.svelte';
  import OriginLine from './rows/OriginLine.svelte';
  import RecordRow from './rows/RecordRow.svelte';
  import TextStep from './rows/TextStep.svelte';
  import ThoughtStep from './rows/ThoughtStep.svelte';
  import TurnLineRow from './rows/TurnLineRow.svelte';
  import UserBubble from './rows/UserBubble.svelte';
  import WithdrawnLine from './rows/WithdrawnLine.svelte';
  import WorkLine from './rows/WorkLine.svelte';
  import VirtualList from './VirtualList.svelte';

  interface Props {
    chat: SessionListItem;
    session: LiveSession;
    cwd: string | null;
    onBottomChange: (atEnd: boolean) => void;
    /** Opens the composer's model menu. */
    onModel: () => void;
    /** The chat's account signs in again. */
    onSignIn: () => void;
  }

  let { chat, session, cwd, onBottomChange, onModel, onSignIn }: Props = $props();
  const t = i18n.t;

  let id = $derived(chat.session.id);
  let items = $derived(session.timeline.items);
  // One session per view.
  const view = untrack(() => session.parts.view);

  // ---- The rows ----

  // A branch reads its parents' history up to each fork point (a read, once per fork point).
  let fork = $derived(chat.session.fork ?? null);
  $effect(() => {
    if (fork && sessions.available) void lineage.load(id, `:${fork.forkPointSeq}`);
  });
  const parentRows = new TurnRows();
  let parents = $derived.by((): ViewRow[] => {
    if (!fork) return [];
    const read = lineage.get(id);
    const sections =
      read && !read.loading && read.sections.length > 0
        ? read.sections
        : [
            {
              link: provisionalLink(fork),
              items: [],
              loading: read?.loading ?? true,
              error: read?.error?.message ?? null,
            },
          ];
    return lineageRows(sections, view.open, parentRows);
  });

  let working = $derived(session.working || session.state === 'starting');
  let waits = $derived(session.openCards.length > 0);
  let lastTurn = $derived(splitTurns(items).at(-1));
  /** The items of the turn that runs. */
  let current = $derived(lastTurn && lastTurn.end === null ? lastTurn.items : []);
  let does = $derived(
    working
      ? liveState({
          starting: session.state === 'starting',
          retrying: session.retrying,
          compacting: session.timeline.compacting,
          waiting: waits,
          items: current,
        })
      : null,
  );
  // The line comes a moment after the last text, so it does not flicker between two of them.
  const SETTLE_MS = 300;
  let afterText = $derived(current.at(-1)?.kind === 'text' && does?.kind === 'working');
  let settled = $state(true);
  $effect(() => {
    settled = !afterText;
    if (!afterText) return;
    const timer = setTimeout(() => (settled = true), SETTLE_MS);
    return () => clearTimeout(timer);
  });
  let live = $derived(afterText && !settled ? null : does);

  const cache = new TurnRows();
  onDestroy(() => {
    cache.clear();
    parentRows.clear();
  });
  let own = $derived(
    viewRows({
      items,
      running: working,
      open: view.open,
      held: (key) => view.held.has(key),
      card: (requestId) => session.cards.find((c) => c.request.id === requestId),
      confirmed: ({ request }) => {
        const asked = elicitationPayload(request).elicitationId;
        return asked !== null && session.parts.cards.completed.has(asked);
      },
      live: () => live,
      cache,
    }),
  );
  let rows = $derived(
    parents.length === 0
      ? own
      : [...parents, ...own.map((row, i): ViewRow => (i === 0 ? { ...row, space: 'block' } : row))],
  );

  // ---- The end: follow, and hold what ends while the view is away ----

  let list: VirtualList<ViewRow> | undefined = $state();
  let atEnd = $state(untrack(() => view.anchor === null));

  function bottom(now: boolean): void {
    atEnd = now;
    onBottomChange(now);
  }

  // A turn that ends while the view is away from the end keeps its work open: it folds once the view
  // is there again, so nothing that is read moves.
  $effect(() => {
    if (atEnd) view.release();
    else if (working && lastTurn && lastTurn.end === null) view.hold(lastTurn.key);
  });

  // A message the user sends is shown.
  let sent = $derived(items.findLast((i) => i.kind === 'user' && i.pending)?.key ?? null);
  $effect(() => {
    if (sent !== null) void tick().then(() => list?.scrollToBottom());
  });

  /** "To the end", which goes once the end shows: the keys stay in the conversation. */
  export function toEnd(): void {
    list?.focus();
    list?.scrollToBottom();
  }

  // ---- What the user opens, and what is asked for ----

  function toggle(row: ViewRow, keys: readonly string[]): void {
    list?.keep(row.key);
    view.open.toggle(keys);
  }

  /**
   * Opens or folds a line of work. One its running turn holds open is folded by a key of its own, so
   * it stays folded when the turn ends; opened again it stays open then.
   */
  function setWork(work: WorkData, open: boolean): void {
    if (work.auto) view.open.set(foldKey(work.id), !open);
    view.open.set(work.id, open);
  }

  /** Opens or folds a step's body; one opened in work that runs keeps that work open when it ends. */
  function toggleStep(row: Extract<ViewRow, { kind: 'step' }>): void {
    list?.keep(row.key);
    const open = !row.open;
    view.open.set(openKey(row.step.key), open);
    if (open && row.at.auto) view.open.set(row.at.work, true);
  }

  // A panel found something in this chat: its fold opens and it comes into view. The request is used
  // once, so new rows never pull the view back to it.
  $effect(() => {
    const asked = view.reveal;
    if (!asked || !list || !session.loaded) return;
    view.reveal = null;
    untrack(() => void show(asked.key));
  });

  // Search found words in this chat: the row of their stored event comes into view the
  // same way, then the words in it are lit. It waits until the chat has that row.
  $effect(() => {
    const asked = sessions.revealing;
    if (asked?.id !== session.id || !list || !session.loaded) return;
    const key = revealKey(items, asked.target);
    if (key === null) return;
    sessions.revealing = null;
    untrack(
      () =>
        void show(key).then((row) => {
          if (row !== null) whenDrawn(row, (el) => showHit(el, asked.target));
        }),
    );
  });

  /** `then` with the row's box once it is in the page (the list draws it a frame or two later). */
  function whenDrawn(key: string, then: (el: HTMLElement) => void, frames = 30): void {
    requestAnimationFrame(() => {
      const el = list?.element(key);
      if (el) then(el);
      else if (frames > 0) whenDrawn(key, then, frames - 1);
    });
  }

  /** Brings what shows `key` into view, opening the work it stands in; the row it scrolled to, null: none. */
  async function show(key: string): Promise<string | null> {
    let row = rowOf(rows, key);
    if (row?.kind === 'work' && row.work.opens && !row.work.open) {
      setWork(row.work, true);
      await tick();
      row = rowOf(rows, key);
    }
    if (!row || !list) return null;
    list.scrollToKey(row.key);
    return row.key;
  }

  /** Alt+Up and Alt+Down go from message to message, the answers' texts and thoughts among them. */
  function onkeydown(event: KeyboardEvent): void {
    if (!event.altKey || event.ctrlKey || event.shiftKey) return;
    const by = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
    if (by === 0) return;
    event.preventDefault();
    const messages = rows.filter(
      (r) =>
        r.kind === 'user' ||
        r.kind === 'injected' ||
        ((r.kind === 'text' || r.kind === 'note') && !r.item.report) ||
        (r.kind === 'thought' && r.item.readable),
    );
    const at = document.activeElement?.closest<HTMLElement>('[data-key]')?.dataset.key;
    const here = messages.findIndex((r) => r.key === at);
    const next = here >= 0 ? messages[here + by] : by < 0 ? messages.at(-1) : messages[0];
    if (!next) return;
    list?.scrollToKey(next.key);
    // The row is in the page in the next frame.
    requestAnimationFrame(() =>
      requestAnimationFrame(() =>
        list?.element(next.key)?.querySelector<HTMLElement>('[data-message]')?.focus({ preventScroll: true }),
      ),
    );
  }

  // ---- What the rows can do ----

  // The last message, once the runtime confirmed it and nothing runs or waits after it.
  let forkFrom = $derived(
    branchPoint(items, {
      working: session.working || session.sending,
      turnOpen: session.timeline.turnOpen,
      queued: session.timeline.queued.length,
    }),
  );
  // An archived chat takes no message: no Retry, Try again or Compact from its rows.
  let idle = $derived(!session.working && !session.sending && sessions.available && !chat.session.archived);

  /**
   * Fork from an answer, once nothing runs or waits: from the chat's last answer the whole
   * conversation (as from its latest message); from an earlier one the CLI resumes at that answer's
   * entry of its transcript, which an answer stored before Monolith kept it does not have.
   */
  function forkOf(row: Extract<ViewRow, { kind: 'text' | 'note' }>): (() => void) | undefined {
    const item: TextItem = row.item;
    // A parent's history above a branch is read-only.
    const history = row.key.startsWith('parent:');
    if (forkFrom === null || !sessions.available || item.parent !== null || item.streaming || history)
      return undefined;
    if (row.kind === 'text' && row.last) return () => void forkAndFocus(id, forkFrom?.itemId ?? null);
    // A cut answer may not be in the CLI's transcript; one stored before Monolith kept its entry has none.
    if (item.uuid === null || item.interrupted) return undefined;
    const at = item.key.slice(item.key.indexOf(':') + 1);
    return () => void forkAndFocus(id, at);
  }

  let account = $derived(accounts.view(chat.session.profileId)?.profile.label ?? '');
  let model = $derived.by(() => {
    const name = chipView(session).model;
    return modelLabel(sessions.catalog(session, chat.session.profileId), name, null) ?? name ?? '';
  });
  let movedTo = $derived(items.findLast((i) => i.kind === 'accountMove')?.to ?? null);
  // The move's Undo while the account it came from is still there to go back to.
  let backThere = $derived.by(() => {
    const from = chat.session.moves?.at(-1)?.from;
    const view = from === undefined ? undefined : accounts.view(from);
    return view !== undefined && !view.removed;
  });

  function act(action: LineAction): void {
    switch (action) {
      case 'signIn':
        onSignIn();
        break;
      case 'retry':
        void sessions.retry(id);
        break;
      case 'compact':
        void sessions.sendText(id, '/compact');
        break;
      case 'model':
        onModel();
        break;
      case 'newChat':
        ui.newChat(chat.session.projectId);
        break;
      case 'handOff': {
        // A move the CLI refused was taken back: its summary goes to that account. A
        // conversation the CLI no longer has goes on as a summary in the chat's own account.
        const failed = items.findLast((i) => i.kind === 'failed');
        if (failed?.kind !== 'failed') break;
        void continuing.openHandOff(id, failed.failure.account?.id ?? chat.session.profileId);
        break;
      }
    }
  }

  function openChat(other: string): void {
    const project = layout.projectOfChat(other);
    if (project !== null) ui.openChat(other, project);
  }
</script>

<!-- The column lines up with the dock's (748 px with 24 px sides, 16 px under 420); its scroll bar
     is drawn over its edge (lib/scrollbars.ts). Under the last row 40 px stay free, so the end of
     the conversation reads as its end; less than the list's `STICK_PX`, so a view that shows the
     last row whole counts as at the end. -->
<VirtualList
  bind:this={list}
  {rows}
  estimate={estimateRow}
  label={t('chat.list')}
  class="h-full pt-5 pb-10"
  innerClass="mx-auto w-full max-w-[748px] @max-[420px]/chat:max-w-none"
  rowClass="px-6 @max-[420px]/chat:px-4"
  start={view.anchor}
  onBottomChange={bottom}
  onleave={(anchor) => (view.anchor = anchor)}
  {onkeydown}
>
  {#snippet row(r: ViewRow)}
    <div style:padding-top="{SPACE_PX[r.space]}px">
      {#if r.kind === 'user'}
        {@const item = r.item}
        <UserBubble
          {item}
          onFork={forkFrom?.key === r.key ? () => void forkAndFocus(id, item.itemId) : undefined}
          onRetry={idle && session.timeline.lastUserMessage() === item
            ? () => void sessions.retry(id)
            : undefined}
        />
      {:else if r.kind === 'injected'}
        <InjectedMessage item={r.item} />
      {:else if r.kind === 'origin'}
        <OriginLine origin={r.origin} />
      {:else if r.kind === 'work'}
        {@const work = r.work}
        <WorkLine
          {work}
          {cwd}
          tokens={session.timeline.output.tokens}
          {session}
          movable={work.live ? movable(current) : null}
          onToggle={() => {
            list?.keep(r.key);
            setWork(work, !work.open);
          }}
        />
      {:else if r.kind === 'thought'}
        <ThoughtStep item={r.item} first={r.at.first} last={r.at.last} />
      {:else if r.kind === 'note'}
        <TextStep
          item={r.item}
          first={r.at.first}
          last={r.at.last}
          tokens={r.reply ? (session.timeline.replies.get(r.item.messageId) ?? null) : null}
          onFork={forkOf(r)}
        />
      {:else if r.kind === 'step'}
        <CallStep
          step={r.step}
          first={r.at.first}
          last={r.at.last}
          {cwd}
          open={r.open}
          whole={r.whole}
          {session}
          onToggle={() => toggleStep(r)}
          onWhole={() => toggle(r, [shownKey(r.step.key)])}
        />
      {:else if r.kind === 'text'}
        <AnswerMessage
          item={r.item}
          tokens={r.reply ? (session.timeline.replies.get(r.item.messageId) ?? null) : null}
          last={r.last}
          onFork={forkOf(r)}
        />
      {:else if r.kind === 'withdrawn'}
        <WithdrawnLine item={r.item} open={r.open} onToggle={() => toggle(r, [r.item.key])} />
      {:else if r.kind === 'record'}
        <RecordRow record={r.record} requestId={r.requestId} />
      {:else if r.kind === 'line'}
        <TurnLineRow
          line={r.line}
          {account}
          {model}
          {movedTo}
          act={r.last && idle ? act : undefined}
          asked={r.asked}
          busy={session.pending === 'retry'}
        />
      {:else}
        <ChatDivider
          divider={r.divider}
          onOpen={openChat}
          name={(other) => chatTitle(app.chat(other)) || null}
          onUndo={idle && backThere && r.divider.kind === 'moved'
            ? () => void continuing.undo(id)
            : undefined}
          undoing={continuing.undoing.has(id)}
        />
      {/if}
    </div>
  {/snippet}
</VirtualList>
