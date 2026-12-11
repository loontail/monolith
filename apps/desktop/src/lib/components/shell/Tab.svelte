<script module lang="ts">
  /**
   * The least the head keeps where the strip is short of room, px (TabStrip counts on these): on
   * screen room for a good part of the chat's title; behind a document on screen less, so that one
   * keeps its own (TabStrip fits it to its room, 112 at least). A head whose whole name takes less
   * keeps all of it and no more. A document never gives way: the documents' row scrolls.
   */
  export const KEEPS = { head: 120, headBehind: 88 } as const;
</script>

<script lang="ts">
  // One tab of the strip, as wide as its icon, its name and its close mark take and never wider, on
  // screen as behind another: a document its whole name up to 240 px, never less (the documents' row
  // scrolls; the one on screen less only where the strip's room is narrower: `--tab-fit`, TabStrip),
  // the head up to 320, what it keeps where the strip is short of room (`KEEPS`) no more than all of
  // it. Its icon stands as far in from its start as its close mark's cross from its end, its name as
  // far from both, so every gap in it is one of two. 32 px high in the middle of the frame row. The one on screen is
  // a plate on the frame, its four corners round, joined to no island (they stand on the frame under
  // the row, each with its own clean top edge): under glass the chosen plate, lighter than the frame,
  // as a chosen segment; without it the islands' tone, in Fog their ring and soft shadow, under forced
  // colours an outline. The others have no ground; under the pointer a faint veil. Pressed, a tab goes
  // into itself under the press's shade; dragged, it is lifted. Each has its type's icon, or a mark in the
  // icon's place, and its name: the head (the chat on screen, or the project's New chat) the chat's
  // icon and title, its status as its tile in the side bar has it (`TILE_STATUS`: a spinner, amber or
  // red) where the icon is, but a stop at a limit and nothing worse a quiet clock (the chat's card is
  // where it is loud); New chat its icon and its name. A document (a file, Git, a page, a chat's
  // plan, Inbox) has its file type's icon or its kind's. Its tooltip names it, with what its status
  // says after it on the head. Every tab that can be closed has its close mark at its end, at rest
  // too, in a room of its own that the name never runs into, so nothing moves under the pointer; one
  // with unsaved edits has a dot in its place until the pointer is over the tab; not while it stands
  // under the strip's fade or past its edge (`cut`), where a close mark would be all of the tab that
  // shows. The head, the chat or New chat, never closes and has none. It is `role="tab"`, so it never
  // drags the window (nor while it is renamed and no tab); the strip hears its clicks and keys.
  //
  // The chat's title is renamed in its head tab: F2 while the chat shows and no field has the keys, or
  // Rename of the chat menu (`tabRename`), make the title the field itself
  // (ChatTitleField), and the tab widens to 320 px for it; it is no tab while it does (a tab's
  // children are its name, and a field there would be out of a screen reader's reach), as a tile of
  // the side bar is no button then. Enter or leaving it saves, Esc keeps the old one; after Enter or
  // Esc the keys go back where they were.
  import { tick, untrack } from 'svelte';
  import { CutText, inlinePlace, StateMark, TabClose, Tip } from '$lib/components/ui';
  import { Clock, FileTypeIcon } from '$lib/components/ui/icons';
  import { limitOnly, markText, MARK_NAME } from '$lib/attention/marks';
  import { tabRename } from '$lib/chat/titleEdit.svelte';
  import { minute } from '$lib/git/minute.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { modalOpen } from '$lib/keys/modal';
  import type { TabRef } from '$lib/layout/strip';
  import { app, layout, sessions } from '$lib/stores';
  import { cn } from '$lib/utils';
  import { files } from '$lib/workspace/files';
  import ChatTitleField from '../chat/ChatTitleField.svelte';
  import { TABS, tabLabel, tabTip, tabTitle } from './registry';
  import { TILE_STATUS } from './side';

  interface Props {
    tab: TabRef;
    active: boolean;
    /** The strip's one tab stop. */
    stop: boolean;
    /** The folder that tells it from another file of its name. */
    hint?: string;
    /** Its close mark is under the strip's fade or beyond its edge. */
    cut?: boolean;
    /** The pointer drags it along the strip. */
    dragging?: boolean;
  }

  let { tab, active, stop, hint, cut = false, dragging = false }: Props = $props();
  const t = i18n.t;

  let entry = $derived(TABS[tab.kind]);
  let head = $derived(tab.kind === 'chat' || tab.kind === 'new');
  let Icon = $derived(entry.icon(tab));
  let file = $derived(entry.file?.(tab) ?? null);
  let mark = $derived(entry.mark?.(tab) ?? null);
  let title = $derived(tabTitle(tab));
  let closable = $derived(layout.closable(tab.id));
  let dirty = $derived(files.isDirty(tab.id));
  let chat = $derived(tab.kind === 'chat' && tab.chatId ? app.chat(tab.chatId) : undefined);
  /** A limit stopped the chat and nothing worse came since: a quiet clock, not the red dot. */
  let limited = $derived(chat !== undefined && limitOnly(mark, chat));
  /** What its mark says (a limit's until when, by the clock). */
  let said = $derived(mark ? (chat ? markText(mark, chat, t, minute.now) : t(MARK_NAME[mark])) : '');
  $effect(() => {
    if (chat?.limitStop) return minute.follow();
  });
  /** The name with what its marks say. */
  let name = $derived(
    [hint ? `${tabLabel(tab)} ${hint}` : tabLabel(tab), said, dirty ? t('ui.unsaved') : '']
      .filter(Boolean)
      .join(', '),
  );

  // ---- Renaming the chat in its tab ----

  let el = $state<HTMLElement | null>(null);
  let editing = $derived(chat !== undefined && tabRename.chatId === chat.session.id);
  /** What had the keys when the edit began: they go back there after Enter or Esc. */
  let before: HTMLElement | null = null;

  $effect.pre(() => {
    if (!editing) return;
    untrack(() => {
      const now = document.activeElement;
      before = now instanceof HTMLElement && now !== document.body ? now : null;
    });
  });

  // A chat that goes from the tab ends its edit; the blur of the field that goes saves it, the chat's
  // it was (ChatTitleField).
  let shownId = $derived(chat?.session.id ?? null);
  $effect(() => {
    const id = shownId;
    return () => {
      if (id !== null) untrack(() => tabRename.end(id));
    };
  });

  function rename(): void {
    if (!chat || !sessions.available || editing) return;
    tabRename.ask(chat.session.id);
  }

  async function renamed(by: 'keys' | 'leaving'): Promise<void> {
    if (!chat) return;
    tabRename.end(chat.session.id);
    if (by !== 'keys') return;
    await tick();
    const back = before?.isConnected && !before.closest('[inert]') ? before : el;
    back?.focus({ preventScroll: true });
  }

  // F2, while the chat is on screen and no field has the focus.
  function onwindowkeydown(event: KeyboardEvent): void {
    if (tab.kind !== 'chat' || !chat || event.key !== 'F2' || event.defaultPrevented || modalOpen()) return;
    if (event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return;
    if (layout.chatOnScreen !== chat.session.id) return;
    const at = event.target instanceof Element ? event.target : null;
    if (at?.closest('input, textarea, [contenteditable="true"], [data-own-esc]')) return;
    // Beside a page the keys are the column's that has the focus.
    if (layout.active.kind !== 'chat' && !at?.closest('[data-center-view="chat"]')) return;
    event.preventDefault();
    rename();
  }

  // ---- Its width ----

  /**
   * Its width with the whole of its name, px, null until the page has laid it out: what it keeps is
   * never more, so a tab whose name is short is as wide as it, and coming on screen widens nothing.
   */
  let whole = $state<number | null>(null);
  /** What the head keeps of its own (KEEPS); a document none: it never shrinks, TabStrip fits the one on screen. */
  let keeps = $derived<number>(head ? (active ? KEEPS.head : KEEPS.headBehind) : 0);
  let least = $derived(Math.min(keeps, whole ?? keeps));

  /**
   * Its own room beside its name (its padding, its icon, its close mark) and the name's words whole,
   * which a cut text keeps on its line unseen (CutText), so this holds however the tab is cut or
   * stretched.
   */
  function measure(): void {
    const room = el?.querySelector<HTMLElement>('[data-tab-name]');
    if (!el || !room || editing) return;
    const texts = room.querySelectorAll<HTMLElement>(':scope > [data-cut-text]');
    const gap = Number.parseFloat(getComputedStyle(room).columnGap) || 0;
    let words = gap * Math.max(0, texts.length - 1);
    const range = document.createRange();
    for (const text of texts) {
      range.selectNodeContents(text);
      words += range.getBoundingClientRect().width;
    }
    // Exactly as the page lays it out (in 64ths of a px), so the tab keeps that width to the 64th.
    whole = el.getBoundingClientRect().width - room.getBoundingClientRect().width + words;
  }

  // What it shows changed (a chat opened in the head, a file renamed): measured again at the start of
  // the next frame, before it is painted, so the click or the key that changed it does not wait for a
  // layout of its own. A font that loads or another text size changes the boxes of its words:
  // measured a frame later too, so what it keeps changes in that frame's layout, not under the
  // observers of this one's.
  $effect(() => {
    void [title, hint, closable];
    if (!el || editing) return;
    let frame = requestAnimationFrame(measure);
    const sizes = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    });
    for (const text of el.querySelectorAll('[data-tab-name] > [data-cut-text]')) sizes.observe(text);
    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
    };
  });
</script>

<svelte:window onkeydown={onwindowkeydown} />

<!-- Its name, the hint after it giving way first; each cut with its ellipsis against its words. A
     new name (the head going to another chat) is a text of its own, cut against the room it has,
     never by what the last one left (its room, what canvas widths missed there): no ellipsis for a
     frame, nor one before the room's end. -->
{#snippet named()}
  {#key title}<CutText text={title} />{/key}
  {#if hint}<CutText text={hint} class={cn('shrink-[999]', active ? 'text-fg' : 'text-muted')} />{/if}
{/snippet}

<Tip text={editing ? '' : (tabTip(tab) ?? '')} note={head ? said : undefined} names={head}>
  {#snippet children({ props })}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex (a tab; renamed, no tab and no tab stop either) -->
    <div
      {...props}
      bind:this={el}
      role={editing ? undefined : 'tab'}
      tabindex={editing ? undefined : stop ? 0 : -1}
      aria-selected={editing ? undefined : active}
      aria-label={editing ? undefined : name}
      aria-keyshortcuts={closable && !editing ? 'Delete' : undefined}
      class={cn(
        'tab group/tab relative flex h-8 items-center gap-2 self-center rounded-md pl-2.5 font-medium whitespace-nowrap focus-inset select-none corner-md nested-1.5',
        active ? 'text-fg' : 'text-muted hover:text-fg',
        // No tab shrinks: the documents' row, which scrolls, gives way (TabStrip). The head gives
        // way only once that row is at its least (`--docs-least`, TabStrip), down to what it keeps
        // (`least`, KEEPS): on screen 120 px, room for a good part of the chat's title, behind a
        // document on screen 88, so that one keeps 112 (TabStrip fits it). A document keeps its
        // whole name: with less room it goes beyond the row's edge, the row scrolls, and "+N"
        // counts it.
        'shrink-0',
        // Where even it does not fit, it takes the room there is (TabStrip). The head is the chat's
        // only title (it has no header), so it has the room a title renamed in it has.
        editing
          ? 'max-w-[320px]'
          : head
            ? 'max-w-[min(320px,calc(100%-var(--docs-least,0px)))]'
            : active
              ? 'max-w-(--tab-fit)'
              : 'max-w-[240px]',
        // Its icon starts 10 px in (`pl-2.5`); the close mark stands in the tab's corner, 6 px before
        // its other edge as under its top (TabClose, its 8 less those 6: `nested-1.5`), its cross 10
        // in too; the name ends 10 px in without one.
        closable ? 'pr-1.5' : 'pr-2.5',
      )}
      style:min-width="{least}px"
      {@attach inlinePlace}
      data-measure={head ? 'tab-head' : 'tab'}
      data-tab-id={tab.id}
      data-tab-kind={tab.kind}
      data-tab-head={head || undefined}
      data-tab-mark={limited ? 'limit' : (mark ?? undefined)}
      data-tab-dirty={dirty || undefined}
      data-on={active || undefined}
      data-dragging={dragging || undefined}
      data-tauri-drag-region={editing ? 'false' : undefined}
    >
      {#if limited}
        <!-- A stop at a limit: quiet here, as its name says until when. -->
        <span
          class={cn('grid w-4 shrink-0 place-items-center', active ? 'text-fg' : 'text-muted')}
          aria-hidden="true"
          data-mark="limit"
        >
          <Clock size={16} />
        </span>
      {:else if mark}
        <!-- A mark stands in the icon's place and takes its room, so the name stays where it is; a
             chat's as its tile has it. -->
        <StateMark state={tab.kind === 'chat' ? TILE_STATUS[mark] : mark} class="w-4" />
      {:else if file !== null}
        <FileTypeIcon name={file} />
      {:else}
        <Icon size={16} class="shrink-0" />
      {/if}
      <!-- It takes the room there is, so the close mark stays at the tab's end. -->
      <span
        class="flex min-w-0 flex-1 items-center gap-2"
        data-tab-name
        {...tab.kind === 'chat' ? { 'data-chat-title': '' } : {}}
      >
        {#if editing && chat}
          <ChatTitleField
            chatId={chat.session.id}
            title={sessions.get(chat.session.id)?.title ?? chat.session.title}
            onend={renamed}
          />
        {:else}
          {@render named()}
        {/if}
      </span>
      {#if closable}
        <!-- Its cross 8 px after the name, as the name stands after the icon (its square 4 px). -->
        <TabClose
          {dirty}
          class={cn('-ml-1', cut && !active && 'invisible')}
          onclose={() => layout.close(tab.id)}
          data-tab-close
        />
      {/if}
    </div>
  {/snippet}
</Tip>

<style>
  /* What it draws stands over the plate its own box draws behind it under the pointer. */
  .tab > :global(*) {
    position: relative;
  }
  /* Under the pointer, a tab that is not on screen: the frame's own veil as big as the tab
     (`--hover-frame`: under glass a faint one, without it a step of the way to the tone of the one on
     screen). On screen, the same layer draws its edge. It fades as the tab's own colours do, at once
     going down; the light under the pointer (theme.css `--press-lit`, where the pointer is,
     lib/pressLight.ts) and its veil are colours in layers it keeps (`--press-glow`, `--veil`). */
  .tab::before {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: inherit;
    background-image: var(--press-lit, none), linear-gradient(var(--veil), var(--veil));
    pointer-events: none;
    transition-property: background-color, box-shadow, --veil, --press-glow;
    transition-duration: var(--motion-hover);
    transition-timing-function: var(--ease);
  }
  .tab:active::before {
    transition-duration: var(--motion-press);
  }
  /* On screen it is there at once, as what is chosen is, for the pointer as for the keys; the one on
     screen before goes in the hover's time, so the two plates never dip together. Pressed, its shade
     comes at once; it goes in the hover's time. */
  .tab[data-on]:not(:active)::before {
    transition-duration: 0s;
  }
  .tab:not([data-on]):hover::before {
    background-color: var(--hover-frame);
  }
  /* On screen, a plate on the frame: the islands' tone with an edge of the line's, the one plate in
     the row with one, in Fog with the islands' soft shadow too (`--depth-sheet`, which is none in
     Dusk, so the edge is a layer of its own). */
  .tab[data-on] {
    background: var(--ground);
    box-shadow: var(--depth-sheet);
  }
  .tab[data-on]::before {
    box-shadow: 0 0 0 1px var(--line);
  }
  /* Under glass, the chosen plate on the frame: lighter than it, its ring lit along its top, a short
     shadow (what it says quietly is in the text's tone there, its hint and its clock: on the frame
     the secondary's, where the frame's glow would take the faintest's from it). Pressed, it goes
     into itself (theme.css, lib/pressLight.ts): a tab not on screen takes a row's faint veil pressed
     (`--press-fill`) under the press's shade (`--press-shade`), seated on the frame (`--press-seat`);
     the one on screen (a press puts it there at once) keeps its plate under a fainter shade
     (`--press-shade-chosen`), a step up from under the pointer. Not while its close mark is pressed,
     while it is dragged, nor once the pointer is dragged away from it (`data-held-off`). Dragged,
     the plate is lifted. The keys' ring on the one on screen takes its rim's own pixel. */
  :global(:root[data-glass]) .tab[data-on] {
    background: var(--chosen-frame);
    box-shadow: 0 1px 3px var(--rim-drop);
  }
  :global(:root[data-glass]) .tab[data-on]::before {
    box-shadow: var(--rim-plate);
  }
  :global(:root[data-glass])
    .tab:active:not([data-dragging], [data-held-off], :has(:global([data-tab-close]:active)))::before {
    --veil: var(--press-shade);
  }
  :global(:root[data-glass])
    .tab[data-on]:active:not(
      [data-dragging],
      [data-held-off],
      :has(:global([data-tab-close]:active))
    )::before {
    --veil: var(--press-shade-chosen);
  }
  :global(:root[data-glass])
    .tab:not([data-on]):active:not([data-dragging], [data-held-off], :has(:global([data-tab-close]:active))) {
    box-shadow: var(--press-seat);
  }
  :global(:root[data-glass])
    .tab:not([data-on]):active:not(
      [data-dragging],
      [data-held-off],
      :has(:global([data-tab-close]:active))
    )::before {
    background-color: var(--press-fill);
  }
  :global(:root[data-glass]) .tab[data-dragging] {
    background: var(--chosen-frame);
    box-shadow: var(--glass-lift);
    color: var(--fg);
  }
  :global(:root[data-glass]) .tab[data-dragging]::before {
    background: none;
    box-shadow: var(--rim-plate);
  }
  :global(:root[data-glass][data-keys]) .tab[data-on]:focus-visible {
    outline-offset: -1px;
  }
  /* Frame and islands are one ground under forced colours: the tab on screen is told by its outline,
     as each island is. */
  @media (forced-colors: active) {
    .tab[data-on] {
      outline: 1px solid CanvasText;
      outline-offset: -1px;
    }
  }
</style>
