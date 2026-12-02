<script lang="ts">
  // The account chip at the right of a header, one look wherever it stands: a pill with the account's
  // avatar, its name and its plan, or in place of the plan what is left of it when that is little, and
  // the account menu. A chat's (`sessionId`) is the chat's own account: at the limit it says nothing
  // (the line in the transcript does), an account that was removed says so and its menu still links
  // another, and in a narrow header only the avatar is left. New chat's (`value` and `onpick`) is the
  // account the chat to be starts under: its menu picks it, for this draft in this project; it also
  // says when the limit is reached (there is no transcript to), and where the header has no room for
  // its words they go first, before the project's name and the plate that say where the chat starts
  // lose theirs: only the avatar is left, the words stay in its name and tooltip.
  import { signOf } from '$lib/identity';
  import { untrack } from 'svelte';
  import { accountLetter } from '$lib/accounts/names';
  import { conditionOf, type AccountCondition } from '$lib/accounts/state.svelte';
  import { AccountAvatar, Button, CutText, Tip } from '$lib/components/ui';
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
  /** A chat's: under this width of the header the name goes, px. */
  const NARROW = 420;
  /** New chat's: what the words take beside the avatar, the small button's gap, px. */
  const GAP = 7;
  /** New chat's: what the header keeps to spare before the words come back, px: they never come and go. */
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
  let name = $derived(
    noteText !== null
      ? t('account.chipState', { account: label, state: noteText })
      : t('account.chip', { account: label }),
  );

  // The words follow the clock while they are on screen.
  $effect(() => untrack(() => limits.show()));

  let place = $state<HTMLElement | null>(null);
  /** Only the avatar shows. */
  let narrow = $state(false);
  // A chat's: by the header's width.
  $effect(() => {
    const header = place?.closest('[data-header]');
    if (draft || !header || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(() => (narrow = header.clientWidth < NARROW));
    watch.observe(header);
    return () => watch.disconnect();
  });

  // New chat's: by the header's free room, its spacer (HeaderBar). The words, which give way first,
  // go once they are cut, and come back once that room holds them.
  /** The account's name and what is left of it, while they show, and the name in them. */
  let words = $state<HTMLElement | null>(null);
  let named = $state<HTMLElement | null>(null);
  /** The words' own width, when they last showed. */
  let wide = 0;
  // Other words are tried again.
  $effect(() => {
    void label;
    void noteText;
    if (draft) narrow = false;
  });
  $effect(() => {
    const header = place?.closest('[data-header]');
    const room = header?.querySelector<HTMLElement>('[data-header-room]');
    const [shown, name] = [words, named];
    if (!draft || !header || !room || typeof ResizeObserver === 'undefined') return;
    const fit = () => {
      if (shown && name) {
        // What of them is cut: of the name, which gives way first, and of the whole.
        const hidden =
          Math.max(0, name.scrollWidth - name.clientWidth) +
          Math.max(0, shown.scrollWidth - shown.clientWidth);
        if (hidden <= 1) return;
        wide = shown.clientWidth + hidden;
        narrow = true;
      } else if (room.clientWidth >= wide + GAP + SPARE) narrow = false;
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
        chevron
        pill
        class={['max-w-[280px]', draft && (narrow ? 'shrink' : 'min-w-0 shrink')]}
        aria-label={name}
        data-account-chip={draft ? undefined : chat?.session.profileId}
        data-draft-account={draft ? view?.profile.id : undefined}
        data-measure={draft ? 'draft-account' : 'account-chip'}
      >
        {#snippet leading()}<AccountAvatar
            letter={accountLetter(label)}
            {color}
            {...signOf(view)}
            size={20}
          />{/snippet}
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

{#if value}
  <!-- Its words give way first: the names before it keep theirs; its avatar stays whole. -->
  <span bind:this={place} class={['flex shrink-[1000]', !narrow && 'min-w-0']}>
    <AccountMenu current={value} mode="new" align="end" offset={16} alignOffset={-11} {onpick} {chip} />
  </span>
{:else if chat}
  <span bind:this={place} class="flex min-w-0 shrink-0">
    {#if view}
      <AccountMenu current={view} mode="chat" {sessionId} align="end" offset={16} alignOffset={-11} {chip} />
    {:else}
      <!-- The accounts are not read yet. -->
      {@render chip({ disabled: true })}
    {/if}
  </span>
{/if}
