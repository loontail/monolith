<script lang="ts">
  // The card that stands in place of the composer: one at a
  // time, the oldest first, the others a page away. Nothing answers it in its first SETTLE_MS on
  // screen: a click waits for the gate, a key too, and a held key never answers; meanwhile its
  // buttons come in over that time, so the wait shows. The keys are the
  // keymap's: `card.allow` presses the primary button where no guard forbids it, `card.deny` refuses
  // with what was typed, `chat.stop` stops; only while the chat is on screen, the focus is in its
  // column or nowhere, and no dialog, menu or list is open. Esc does nothing here (the frame keeps it
  // from the chat); a menu inside closes on it.
  import { tick, untrack } from 'svelte';
  import { prefersReducedMotion } from 'svelte/motion';
  import { IconButton } from '$lib/components/ui';
  import { ChevronLeft, ChevronRight } from '$lib/components/ui/icons';
  import { decisionKind, SETTLE_MS } from '$lib/cards/decision';
  import { countdown } from '$lib/cards/model';
  import { Gate } from '$lib/gate.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { modalOpen } from '$lib/keys/modal';
  import { overlays } from '$lib/overlays.svelte';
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
  }

  let { session, entry, visible }: Props = $props();
  const t = i18n.t;

  // It settles once it is on screen: when another card comes, when its tab shows again and when the
  // window comes back, not when this card's state changes (sending, failed). A card in a tab that is
  // not on screen, or in a window that is not in front, takes nothing.
  const gate = new Gate(SETTLE_MS);
  let requestId = $derived(entry.request.id);
  $effect(() => {
    void requestId;
    if (!visible) {
      untrack(() => gate.hide());
      return;
    }
    untrack(settle);
    return () => gate.hide();
  });

  /**
   * It settles (again): the buttons that wait for it come in over that time, so they do not look
   * dead meanwhile but on their way; at once for a user who prefers less motion.
   */
  function settle(): void {
    gate.show();
    void tick().then(() => {
      if (!root || prefersReducedMotion.current) return;
      for (const button of root.querySelectorAll<HTMLElement>('[data-decision] button:disabled'))
        button.animate?.([{ opacity: 0.35 }, { opacity: 1 }], { duration: SETTLE_MS, easing: 'linear' });
    });
  }

  // The window comes to the front: the click that brings it may land on the card, so it settles
  // again (the window takes the focus on that click's press, before the click). Hidden (minimized),
  // it takes nothing.
  function onfocus(): void {
    if (visible) settle();
  }
  function onvisibilitychange(): void {
    if (document.visibilityState === 'hidden') gate.hide();
    else if (visible) settle();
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

<div bind:this={root} class="flex max-h-[min(60vh,560px)] min-h-0 flex-col" data-card-dock={kind}>
  {#key entry.request.id}
    {#if kind === 'permission'}
      <PermissionCard bind:this={card} {entry} {gate} context={project} before={pager} after={timeLeft} />
    {:else if kind === 'question'}
      <QuestionCard bind:this={card} {entry} {gate} context={project} before={pager} after={timeLeft} />
    {:else if kind === 'plan'}
      <PlanCard bind:this={card} {entry} {gate} context={project} before={pager} after={timeLeft} />
    {:else if kind === 'elicitation'}
      <ElicitationCard bind:this={card} {entry} {gate} context={project} before={pager} after={timeLeft} />
    {:else}
      <UnknownCard bind:this={card} {entry} {gate} context={project} before={pager} after={timeLeft} />
    {/if}
  {/key}
</div>
