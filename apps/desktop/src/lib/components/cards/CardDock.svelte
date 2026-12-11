<script lang="ts">
  // The card that stands in place of the composer: one at a
  // time, the oldest first, the others a page away. Nothing answers it in its first SETTLE_MS on
  // screen: a click waits for the gate, a key too, and a held key never answers. The keys are the
  // keymap's: `card.allow` presses the primary button where no guard forbids it, `card.deny` refuses
  // with what was typed, `chat.stop` stops; only while the chat is on screen, the focus is in its
  // column or nowhere, and no dialog, menu or list is open. Esc does nothing here (the frame keeps it
  // from the chat); a menu inside closes on it.
  import { untrack } from 'svelte';
  import { IconButton } from '@monolith/design-system';
  import { ChevronLeft, ChevronRight } from '@monolith/design-system/icons';
  import { decisionKind, SETTLE_MS } from '$lib/cards/decision';
  import { countdown } from '$lib/cards/model';
  import { Gate } from '@monolith/design-system/gate';
  import { i18n } from '$lib/i18n/index.svelte';
  import { modalOpen } from '$lib/keys/modal';
  import { overlays } from '@monolith/design-system/overlays';
  import { app, keymap, layout, sessions } from '$lib/stores';
  import type { CardEntry } from '$lib/stores/cards.svelte';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import ElicitationCard from './ElicitationCard.svelte';
  import type { CardKeys } from './frame';
  import PermissionCard from './PermissionCard.svelte';
  import PlanCard from './PlanCard.svelte';
  import QuestionCard from './QuestionCard.svelte';
  import UnknownCard from './UnknownCard.svelte';

  interface Props {
    session: LiveSession;
    entry: CardEntry;
    /** Its tab is the one on screen. */
    visible: boolean;
    /** It stands under the plan's own document: a plan's card leaves out its first lines. */
    underPlan?: boolean;
  }

  let { session, entry, visible, underPlan = false }: Props = $props();
  const t = i18n.t;

  // It settles once it is on screen: when another card comes, when its tab shows again and when the
  // window comes back, not when this card's state changes (sending, failed). A card in a tab that is
  // not on screen, or in a window that is not in front, takes nothing. A card that comes back into
  // view settles without fading its buttons out and in again: they only take nothing meanwhile.
  const gate = new Gate(SETTLE_MS);
  let requestId = $derived(entry.request.id);
  /** The card the gate last settled for. */
  let settled: string | null = null;
  $effect(() => {
    const id = requestId;
    if (!visible) {
      untrack(() => gate.hide());
      return;
    }
    untrack(() => gate.show(settled === id));
    settled = id;
    return () => gate.hide();
  });

  // The window comes to the front: the click that brings it may land on the card, so it settles
  // again (the window takes the focus on that click's press, before the click). Hidden (minimized),
  // it takes nothing.
  function onfocus(): void {
    if (visible) gate.show(true);
  }
  function onvisibilitychange(): void {
    if (document.visibilityState === 'hidden') gate.hide();
    else if (visible) gate.show(true);
  }

  let kind = $derived(decisionKind(entry.request));
  // The card names its chat's project only where another project is on screen: the side bar's switcher
  // says the one that is.
  let projectId = $derived(app.chat(session.id)?.session.projectId ?? null);
  let project = $derived(
    projectId !== null && projectId !== layout.projectId ? app.project(projectId)?.name : undefined,
  );

  let open = $derived(session.parts.cards.open);
  let at = $derived(open.findIndex((c) => c.request.id === entry.request.id));

  // The time left shows in the last ten minutes, by the second.
  let now = $state(Date.now());
  $effect(() => {
    if (entry.request.expiresAt === null) return;
    now = Date.now();
    const timer = setInterval(() => (now = Date.now()), 1000);
    return () => clearInterval(timer);
  });
  let left = $derived(countdown(entry.request.expiresAt, now));

  let root = $state<HTMLElement | null>(null);
  let card = $state<CardKeys | undefined>();

  // A card no key may approve gives the focus it was given to Deny, once Deny takes a press.
  $effect(() => {
    if (!gate.armed || !root) return;
    const frame = root.querySelector<HTMLElement>('[data-decision]');
    const to = root.querySelector<HTMLElement>('[data-card-focus]');
    if (to && frame && document.activeElement === frame) to.focus({ preventScroll: true });
  });

  /** The focus is in this chat's column, or nowhere. */
  function ours(): boolean {
    const active = document.activeElement;
    if (active === null || active === document.body) return true;
    return root?.closest('[data-chat-column]')?.contains(active) === true;
  }

  /** A menu, a list or a popover is open (a dialog is `modalOpen`). */
  function floating(): boolean {
    return overlays.list.some((o) => o.kind === 'menu' || o.kind === 'popover' || o.kind === 'sheet');
  }

  /** A text field other than the card's reason holds text: Ctrl+Backspace is its own. */
  function typing(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement) || target.closest('[data-card-reason]')) return false;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)
      return target.value !== '';
    return target.isContentEditable && (target.textContent ?? '') !== '';
  }

  /**
   * A control took the key. A choice's checkbox only keeps Enter from a form (it prevents the
   * default and does nothing else with it): the card's keys still act on it.
   */
  function taken(event: KeyboardEvent): boolean {
    if (!event.defaultPrevented) return false;
    const on = event.target instanceof HTMLElement ? event.target : null;
    return !(event.key === 'Enter' && on?.getAttribute('role') === 'checkbox' && root?.contains(on));
  }

  function onkeydown(event: KeyboardEvent): void {
    if (taken(event) || !visible || !ours() || floating()) return;
    const action = keymap.match(event, { terminal: false, modal: modalOpen(), chat: true });
    if (action === 'chat.stop') {
      event.preventDefault();
      void sessions.stopWork(session.id);
      return;
    }
    if (action !== 'card.allow' && action !== 'card.deny') return;
    if (action === 'card.deny' && typing(event.target)) return;
    event.preventDefault();
    // A held key answers nothing: only a press that began once the card could take one.
    if (event.repeat || !gate.armed || !card) return;
    if (action === 'card.allow') card.allow();
    else card.refuse();
  }
</script>

<svelte:window {onkeydown} {onfocus} />
<svelte:document {onvisibilitychange} />

{#snippet pager()}
  {#if open.length > 1}
    <span class="-my-1 flex shrink-0 items-center" data-card-pager>
      <IconButton
        size="sm"
        icon={ChevronLeft}
        iconSize={14}
        label={t('card.prev')}
        disabled={at <= 0}
        onclick={() => session.parts.cards.page(-1)}
      />
      <IconButton
        size="sm"
        icon={ChevronRight}
        iconSize={14}
        label={t('card.next')}
        disabled={at < 0 || at >= open.length - 1}
        onclick={() => session.parts.cards.page(1)}
      />
    </span>
  {/if}
{/snippet}

{#snippet timeLeft()}
  {#if left !== null}
    <span class="shrink-0 text-muted tabular-nums" data-card-left>{t('card.left', { left })}</span>
  {/if}
{/snippet}

<div bind:this={root} class="flex max-h-dock min-h-0 flex-col" data-card-dock={kind}>
  {#key entry.request.id}
    {#if kind === 'permission'}
      <PermissionCard bind:this={card} {entry} {gate} context={project} before={pager} after={timeLeft} />
    {:else if kind === 'question'}
      <QuestionCard bind:this={card} {entry} {gate} context={project} before={pager} after={timeLeft} />
    {:else if kind === 'plan'}
      <PlanCard
        bind:this={card}
        {entry}
        {gate}
        context={project}
        before={pager}
        after={timeLeft}
        excerpt={!underPlan}
      />
    {:else if kind === 'elicitation'}
      <ElicitationCard bind:this={card} {entry} {gate} context={project} before={pager} after={timeLeft} />
    {:else}
      <UnknownCard bind:this={card} {entry} {gate} context={project} before={pager} after={timeLeft} />
    {/if}
  {/key}
</div>
