<script lang="ts">
  // The menu of an account chip (docs/design/redesign/accounts-settings.md 2.10). In a chat its
  // account, in New chat every account, in the order they were linked: none is sorted, marked, hidden
  // or disabled by its limits (hard constraint 5). Opening it asks for fresh figures through a chat of
  // the account that runs; the rows follow in place. A signed-out account leads to its sign-in, and
  // then back here.
  import { untrack, type Snippet } from 'svelte';
  import { conditionOf, type AccountCondition } from '$lib/accounts/state.svelte';
  import { signedIn } from '$lib/accounts/signin';
  import { Menu, type Align } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProfileId, ProfileView } from '$lib/runtime/types';
  import { accounts, limits, link, linkAccount, ui } from '$lib/stores';
  import AccountMark from './AccountMark.svelte';

  let {
    current,
    mode,
    onpick,
    align,
    offset,
    alignOffset,
    chip,
  }: {
    /** The account that is chosen. */
    current: ProfileView;
    mode: 'chat' | 'new';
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

  let rows = $derived(mode === 'new' ? accounts.live : [current]);

  $effect(() => {
    if (!open) return;
    const ids = untrack(() => rows.filter((view) => !view.removed).map((view) => view.profile.id));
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

  function run(view: ProfileView, condition: AccountCondition): void {
    const id = view.profile.id;
    if (mode === 'new') onpick?.(id);
    if (condition.kind === 'program') ui.openSettings('about', { row: 'program-claude' });
    else if (condition.kind === 'signedOut' || condition.kind === 'signingIn')
      void accounts.signInAgain(id).then(() => {
        if (mode === 'chat') signingIn = id;
      });
  }

  const tone = (condition: AccountCondition) =>
    condition.kind === 'program' || condition.kind === 'removed' ? 'muted' : 'attention';
</script>

<Menu.Root kind="pick" bind:open>
  <Menu.Trigger>
    {#snippet child({ props })}{@render chip(props)}{/snippet}
  </Menu.Trigger>
  <Menu.Content width={344} {align} {offset} {alignOffset} label={t('account.account')}>
    <Menu.Label>{t('account.account')}</Menu.Label>
    <Menu.Picks value={current.profile.id}>
      {#each rows as view (view.profile.id)}
        {@const condition = conditionOf(view)}
        <Menu.Pick
          value={view.profile.id}
          detail={condition.kind === 'fine' ? undefined : condition.text}
          tone={tone(condition)}
          working={condition.kind === 'signingIn'}
          onselect={() => run(view, condition)}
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
