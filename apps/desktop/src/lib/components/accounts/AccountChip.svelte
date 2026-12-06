<script lang="ts">
  // The account chip at the start of a chat's own head (chat/header/ChatHead), one look wherever it
  // stands: words with the account's avatar, its name and its plan (a pill's plate under the pointer
  // only, nothing at rest), or in place of the plan what is
  // left of it when that is little, and the account menu under it. A chat's (`sessionId`) is the
  // chat's own account: at the limit it says nothing (the line in the transcript does), an account
  // that was removed says so and its menu still links another. New chat's (`value` and `onpick`) is
  // the account the chat to be starts under: its menu picks it, for this draft in this project; it
  // also says when the limit is reached (there is no transcript to). Both give way alike where the
  // row (`[data-header]`) has no room for their words: first the account's name is cut, down to
  // about five letters (what is left of the plan stays whole), then the words go, and come back once
  // the row's free room (`[data-header-room]`) holds them with the name at least that long; only the
  // avatar is left, the words stay in its name and tooltip.
  import { signOf } from '$lib/identity';
  import { untrack } from 'svelte';
  import { accountLetter } from '$lib/accounts/names';
  import { conditionOf, type AccountCondition } from '$lib/accounts/state.svelte';
  import { AccountAvatar, Button, CutText, StateMark, Tip } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProfileId, ProfileView } from '$lib/runtime/types';
  import { accounts, app, limits } from '$lib/stores';
  import AccountMenu from './AccountMenu.svelte';

  let {
    sessionId = null,
    value = null,
    onpick,
  }: {
    /** The chat whose account this is. */
    sessionId?: string | null;
    /** New chat: the account that is chosen (`accounts.resolve`). */
    value?: ProfileView | null;
    /** New chat: another account was picked, or a new one linked. */
    onpick?: (id: ProfileId) => void;
  } = $props();

  const t = i18n.t;
  /** How far the account's name is cut before the words go, px: about five letters. */
  const NAME_FLOOR = 56;
  /** What the row keeps to spare before the words come back, px: they never come and go. */
  const SPARE = 4;

  let draft = $derived(value !== null);
  let chat = $derived(sessionId === null ? undefined : app.chat(sessionId));
  let view = $derived(value ?? accounts.view(chat?.session.profileId));
  let label = $derived(view?.profile.label ?? chat?.profileLabel ?? '');
  let color = $derived(view?.profile.color ?? chat?.profileColor ?? '');
  let condition = $derived(view ? conditionOf(view) : null);
  // Never fine-looking while it cannot answer: signed out, or still signing in.
  let note = $derived.by((): AccountCondition | null => {
    const kind = condition?.kind;
    const shown =
      kind === 'low' ||
      kind === 'signedOut' ||
      kind === 'signingIn' ||
      kind === 'removed' ||
      (draft && kind === 'reached');
    return condition && shown ? condition : null;
  });
  let noteText = $derived(note && 'text' in note ? note.text : null);
  /** The words after the name, as the chip shows them: what is left of the plan, else the plan. */
  let after = $derived(note ? noteText : (view?.plan?.label ?? null));
  // Its name holds the words it shows (WCAG 2.5.3): a voice that says them finds it.
  let name = $derived(
    after !== null
      ? t('account.chipState', { account: label, state: after })
      : t('account.chip', { account: label }),
  );

  // The words follow the clock while they are on screen.
  $effect(() => untrack(() => limits.show()));

  let place = $state<HTMLElement | null>(null);
  /** Only the avatar shows. */
  let narrow = $state(false);

  // By the row's free room, its spacer. The words go once the name would be cut under its floor, and
  // come back once that room holds them with the name at its floor.
  /** The account's name and what is left of it, while they show, and the name in them. */
  let words = $state<HTMLElement | null>(null);
  let named = $state<HTMLElement | null>(null);
  /** The chip's width with its words and the name at its floor, when they last showed. */
  let wide = 0;
  // Other words are tried again.
  $effect(() => {
    void label;
    void noteText;
    narrow = false;
  });
  $effect(() => {
    const header = place?.closest('[data-header]');
    const room = header?.querySelector<HTMLElement>('[data-header-room]');
    const [shown, name] = [words, named];
    if (!header || !room || typeof ResizeObserver === 'undefined') return;
    const fit = () => {
      const chip = place?.offsetWidth ?? 0;
      if (shown && name) {
        // What they are short of: the name below its floor (its whole width, where that is less),
        // and the whole past it.
        const floor = Math.min(NAME_FLOOR, name.scrollWidth);
        const short =
          Math.max(0, floor - name.clientWidth) + Math.max(0, shown.scrollWidth - shown.clientWidth);
        if (short <= 1) return;
        wide = chip + short;
        narrow = true;
      } else {
        // The spacer's own least width stays the row's.
        const least = parseFloat(getComputedStyle(room).minWidth) || 0;
        if (room.clientWidth - least >= wide - chip + SPARE) narrow = false;
      }
    };
    const watch = new ResizeObserver(fit);
    watch.observe(header);
    watch.observe(room);
    if (shown) watch.observe(shown);
    if (name) watch.observe(name);
    return () => watch.disconnect();
  });
</script>

{#snippet chip(props: Record<string, unknown>)}
  <Tip text={narrow ? (noteText === null ? label : `${label}, ${noteText}`) : ''}>
    {#snippet children({ props: tip })}
      <Button
        {...tip}
        {...props}
        size="sm"
        variant="words"
        chevron={!narrow}
        pill
        class={['max-w-[280px] shrink', !narrow && 'min-w-0']}
        aria-label={name}
        data-account-chip={draft ? undefined : chat?.session.profileId}
        data-draft-account={draft ? view?.profile.id : undefined}
        data-measure={draft ? 'draft-account' : 'account-chip'}
      >
        {#snippet leading()}
          <span class="relative flex">
            <AccountAvatar letter={accountLetter(label)} {color} {...signOf(view)} size={20} />
            <!-- Without its words, what is left of it or that it was removed is a dot on it. -->
            {#if narrow && note}
              <StateMark
                state={note.kind === 'removed' ? 'stopped' : 'needsYou'}
                size="badge"
                label=""
                class="absolute -top-0.5 -right-0.5"
                data-account-dot
              />
            {/if}
          </span>
        {/snippet}
        {#if !narrow}
          <span bind:this={words} class="flex min-w-0 items-baseline gap-1.5" data-account-words>
            <span
              class="grid min-w-0"
              {@attach (box) => {
                named = box.firstElementChild as HTMLElement | null;
                return () => (named = null);
              }}
            >
              <CutText text={label} />
            </span>
            {#if note}
              <span
                class={['shrink-0 tabular-nums', note.kind === 'removed' ? 'text-muted' : 'text-attention']}
                data-account-note
              >
                {noteText}
              </span>
            {:else if view?.plan}
              <span class="shrink-0 font-normal text-muted" data-account-plan>{view.plan.label}</span>
            {/if}
          </span>
        {/if}
      </Button>
    {/snippet}
  </Tip>
{/snippet}

<!-- Its words give way before the branch beside it; its avatar stays whole. -->
{#if value}
  <span bind:this={place} class={['flex shrink-[1000]', !narrow && 'min-w-0']}>
    <AccountMenu current={value} mode="new" align="start" {onpick} {chip} />
  </span>
{:else if chat}
  <span bind:this={place} class={['flex shrink-[1000]', !narrow && 'min-w-0']}>
    {#if view}
      <AccountMenu current={view} mode="chat" {sessionId} align="start" {chip} />
    {:else}
      <!-- The accounts are not read yet. -->
      {@render chip({ disabled: true })}
    {/if}
  </span>
{/if}
