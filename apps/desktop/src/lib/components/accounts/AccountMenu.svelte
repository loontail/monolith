<script lang="ts">
  // The menu of an account chip: one list of every
  // account, in the order they were linked, the current one checked, and the way to link another.
  // None is sorted, marked, hidden or disabled by its limits (hard constraint 5). In New chat a row
  // picks the account; in a chat another account's row asks to continue the chat there, in its
  // dialog, and the chat's own row does nothing. Opening it asks for fresh figures through a chat of
  // the account that runs; the rows follow in place. A signed-out account leads to its sign-in, and
  // then back here. A chat that answers holds back only the rows that would move it; an
  // organization's chats go only where the user switched it on, and such a row leads to that switch
  // (a removed account's switch cannot be reached: the row only says it is off). The gate is that of
  // the account a continue starts from: a pending move's source, which the core takes back first.
  // The chat of a removed account stands first and has no conversation left to move: the other
  // rows lead to a new chat with a summary.
  import { untrack, type Snippet } from 'svelte';
  import { conditionOf, type AccountCondition } from '$lib/accounts/state.svelte';
  import { signedIn } from '$lib/accounts/signin';
  import { Menu, type Align } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProfileId, ProfileView, SessionId } from '$lib/runtime/types';
  import { accounts, continuing, limits, link, linkAccount, sessions, ui } from '$lib/stores';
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
    offset: number;
    alignOffset?: number;
    /** What opens it. */
    chip: Snippet<[Record<string, unknown>]>;
  } = $props();

  const t = i18n.t;
  let open = $state(false);
  /** The account whose sign-in this menu asked for. */
  let signingIn = $state<ProfileId | null>(null);

  /** Every account as they were linked; a chat's removed account stands before them. */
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

  const tone = (condition: AccountCondition) =>
    condition.kind === 'program' || condition.kind === 'removed' ? 'muted' : 'attention';
</script>

<!-- New chat picks an account (its picked row has the focus); a chat's menu acts. -->
<Menu.Root kind={mode === 'new' ? 'pick' : 'action'} bind:open>
  <Menu.Trigger>
    {#snippet child({ props })}{@render chip(props)}{/snippet}
  </Menu.Trigger>
  <Menu.Content width={344} {align} {offset} {alignOffset} label={t('account.account')}>
    <Menu.Label>{answering && rows.some(away) ? t('account.afterAnswer') : t('account.account')}</Menu.Label>
    <!-- In a chat the check stays where it is: another account's row asks first. -->
    <Menu.Picks value={current.profile.id} onchange={mode === 'chat' ? () => undefined : undefined}>
      {#each rows as view (view.profile.id)}
        {@const condition = conditionOf(view)}
        {@const step = stepOf(view, condition, away(view))}
        {@const limit = condition.kind === 'low' || condition.kind === 'reached' ? condition.text : null}
        {#snippet summaryLine()}<span class="text-attention">{limit}</span> · {t(
            'continue.summary',
          )}{/snippet}
        <Menu.Pick
          value={view.profile.id}
          detail={step === 'switch'
            ? t('continue.off', { account: source.profile.label })
            : step === 'handOff'
              ? limit !== null
                ? summaryLine
                : t('continue.summary')
              : condition.kind !== 'fine'
                ? condition.text
                : undefined}
          tone={step === 'switch' || step === 'handOff' ? 'muted' : tone(condition)}
          working={condition.kind === 'signingIn'}
          dim={step === 'switch'}
          disabled={(step === 'continue' && answering) || (step === 'switch' && source.removed)}
          onselect={() => pick(view, step)}
        >
          {#snippet leading()}<AccountMark account={view} size={26} />{/snippet}
          {view.profile.label}
          {#if view.plan}<span class="text-muted">{view.plan.label}</span>{/if}
        </Menu.Pick>
      {/each}
    </Menu.Picks>
    <Menu.Add onselect={() => linkAccount(mode === 'new' ? (id) => onpick?.(id) : null)}>
      {t('account.link')}
    </Menu.Add>
  </Menu.Content>
</Menu.Root>
