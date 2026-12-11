<script lang="ts">
  // The menu of an account chip: one list of every
  // account, in the order they were linked, and the way to link another. None is sorted, marked,
  // hidden or disabled by its limits (hard constraint 5). In New chat a row picks the account and the
  // current one is checked. In a chat the chat's own account is the card at the head (its plan, its
  // e-mail and its own limits; it leads to its page in Settings) and is not a row again; another
  // account's row asks to continue the chat there, in its dialog. Opening it asks for fresh figures
  // through a chat of the account that runs; the rows follow in place. A signed-out account leads to
  // its sign-in, and then back here. A chat that answers holds back only the rows that would move it;
  // an organization's chats go only where the user switched it on, and such a row leads to that
  // switch (a removed account's switch cannot be reached: the row only says it is off). The gate is
  // that of the account a continue starts from: a pending move's source, which the core takes back
  // first. The chat of a removed account has no conversation left to move: the other rows lead to a
  // new chat with a summary.
  import { untrack, type Snippet } from 'svelte';
  import { conditionOf, type AccountCondition } from '$lib/accounts/state.svelte';
  import { signedIn } from '$lib/accounts/signin';
  import { CutText, Menu, type Align } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProfileId, ProfileView, SessionId } from '$lib/runtime/types';
  import { POP_WIDTH } from '@monolith/design-system/sizes';
  import { accounts, continuing, limits, link, linkAccount, sessions, ui } from '$lib/stores';
  import AccountCard from './AccountCard.svelte';
  import AccountMark from './AccountMark.svelte';

  let {
    current,
    mode,
    sessionId = null,
    onpick,
    align,
    offset,
    alignOffset,
    chip,
  }: {
    /** The account that is chosen. */
    current: ProfileView;
    mode: 'chat' | 'new';
    /** The chat whose account this is (`mode: 'chat'`). */
    sessionId?: SessionId | null;
    /** New chat: another account was picked, or a new one linked. */
    onpick?: (id: ProfileId) => void;
    align: Align;
    /** From what opens it, px; by default a menu's. */
    offset?: number;
    alignOffset?: number;
    /** What opens it. */
    chip: Snippet<[Record<string, unknown>]>;
  } = $props();

  const t = i18n.t;
  let open = $state(false);
  /** The account whose sign-in this menu asked for. */
  let signingIn = $state<ProfileId | null>(null);

  /** Every account as they were linked; a chat's removed account (its card) stands before them. */
  let rows = $derived(mode === 'chat' && current.removed ? [current, ...accounts.live] : accounts.live);
  /** A row of a chat's menu that would take the chat to another account. */
  const away = (view: ProfileView): boolean =>
    mode === 'chat' && sessionId !== null && view.profile.id !== current.profile.id;
  /** The chat answers now: a move waits for the answer. */
  let answering = $derived.by(() => {
    const chat = sessionId ? sessions.get(sessionId) : undefined;
    return chat !== undefined && (chat.working || chat.sending || chat.state === 'starting');
  });

  $effect(() => {
    if (!open) return;
    const ids = untrack(() => rows.map((view) => view.profile.id));
    return untrack(() => {
      void limits.refresh(ids);
      return limits.show();
    });
  });

  // It is over: signed in, the menu is back; cancelled, it is not.
  $effect(() => {
    const id = signingIn;
    if (id === null || link.kind !== null || accounts.dialog !== null) return;
    signingIn = null;
    const view = accounts.view(id);
    if (view && signedIn(view)) open = true;
  });

  /** Where a row leads. */
  type Step = 'about' | 'signIn' | 'switch' | 'continue' | 'handOff' | 'none';

  /** Where a continue of the chat starts: its pending move's source, else its own account. */
  let source = $derived(
    mode === 'chat' && sessionId !== null
      ? (accounts.view(continuing.sourceOf(sessionId) ?? undefined) ?? current)
      : current,
  );

  /** An organization's chats go only where its switch is on; back to the source is no move. */
  const switchedOff = (to: ProfileView): boolean =>
    to.profile.id !== source.profile.id &&
    source.plan?.kind === 'organization' &&
    !source.continueTo.includes(to.profile.id);

  function stepOf(view: ProfileView, condition: AccountCondition, other: boolean): Step {
    if (condition.kind === 'program') return 'about';
    if (condition.kind === 'signedOut' || condition.kind === 'signingIn') return 'signIn';
    if (other && switchedOff(view)) return 'switch';
    // Its folder went with it (profileRemoved is not offered).
    if (other && source.removed) return 'handOff';
    return other ? 'continue' : 'none';
  }

  function run(view: ProfileView, step: Step): void {
    const id = view.profile.id;
    switch (step) {
      case 'about':
        ui.openSettings('about', { row: 'program-claude' });
        break;
      case 'signIn':
        void accounts.signInAgain(id).then(() => {
          if (mode === 'chat') signingIn = id;
        });
        break;
      case 'switch':
        ui.openSettings('aiAccounts', { account: source.profile.id, row: `continue-${id}` });
        break;
      case 'continue':
        if (sessionId) void continuing.ask(sessionId, id);
        break;
      case 'handOff':
        if (sessionId) void continuing.openHandOff(sessionId, id);
        break;
      case 'none':
        break;
    }
  }

  function pick(view: ProfileView, step: Step): void {
    if (mode === 'new') onpick?.(view.profile.id);
    run(view, step);
  }
</script>

<!-- New chat picks an account (its picked row has the focus); a chat's menu acts. -->
<Menu.Root kind={mode === 'new' ? 'pick' : 'action'} bind:open>
  <Menu.Trigger>
    {#snippet child({ props })}{@render chip(props)}{/snippet}
  </Menu.Trigger>
  <Menu.Content width={POP_WIDTH.lg} {align} {offset} {alignOffset} label={t('account.account')}>
    {#if mode === 'chat'}
      {@const condition = conditionOf(current)}
      {@const own = stepOf(current, condition, false)}
      <AccountCard view={current} />
      <!-- While it signs in already, the row brings that sign-in forward instead of starting one. -->
      {#if own === 'signIn' || own === 'about'}
        <Menu.Item onselect={() => run(current, own)}>
          {own === 'about'
            ? t('continue.do.openAbout')
            : condition.kind === 'signingIn'
              ? t('account.signIn.show')
              : t('account.signIn.action')}
        </Menu.Item>
      {/if}
      {#if answering && rows.some(away)}<Menu.Label>{t('account.afterAnswer')}</Menu.Label>{/if}
    {:else}
      <Menu.Label>{t('account.account')}</Menu.Label>
    {/if}
    <!-- In a chat no row is checked (its own account is the card): another account's row asks first. -->
    <Menu.Picks
      value={current.profile.id}
      label={mode === 'chat' && !(answering && rows.some(away)) ? t('account.others') : undefined}
      onchange={mode === 'chat' ? () => undefined : undefined}
    >
      {#each rows as view (view.profile.id)}
        {#if mode === 'new' || view.profile.id !== current.profile.id}
          {@const condition = conditionOf(view)}
          {@const step = stepOf(view, condition, away(view))}
          <!-- A word at the end: what is left and of which window ("Week: 9% left"), or that it cannot
               answer; what a row leads to under it. -->
          {@const word =
            condition.kind === 'low' ||
            condition.kind === 'reached' ||
            condition.kind === 'signedOut' ||
            condition.kind === 'signingIn'
              ? condition
              : null}
          <Menu.Pick
            value={view.profile.id}
            detail={step === 'switch'
              ? t('continue.off', { account: source.profile.label })
              : step === 'handOff'
                ? t('continue.summary')
                : condition.kind === 'program'
                  ? condition.text
                  : undefined}
            tone="muted"
            dim={step === 'switch'}
            disabled={(step === 'continue' && answering) || (step === 'switch' && source.removed)}
            onselect={() => pick(view, step)}
          >
            {#snippet leading()}<AccountMark account={view} size={20} />{/snippet}
            <span class="flex min-w-0 items-baseline gap-1.5">
              <CutText text={view.profile.label} />
              {#if view.plan}<span class="shrink-0 text-muted">{view.plan.label}</span>{/if}
              {#if word}
                <span
                  class={[
                    'ml-auto shrink-0 pl-2 text-label tabular-nums',
                    word.kind === 'signingIn' ? 'text-muted' : 'text-attention',
                  ]}
                  data-account-word={word.kind}
                >
                  {word.kind === 'low' ? word.named : word.text}
                </span>
              {/if}
            </span>
          </Menu.Pick>
        {/if}
      {/each}
    </Menu.Picks>
    <Menu.Add lead={20} onselect={() => linkAccount(mode === 'new' ? (id) => onpick?.(id) : null)}>
      {t('account.link')}
    </Menu.Add>
  </Menu.Content>
</Menu.Root>
