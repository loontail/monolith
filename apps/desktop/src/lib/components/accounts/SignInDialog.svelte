<script lang="ts">
  // An account signs in (again), asked for from a menu, a chat or New chat.
  // In Settings the steps stand in the account's own card; the console
  // is always here, where there is room for it.
  import { signOf } from '@monolith/design-system/identity';
  import { AccountAvatar, Button, CardList, CutText, Dialog } from '@monolith/design-system';
  import { accountLetter, planText } from '$lib/accounts/names';
  import { i18n } from '$lib/i18n/index.svelte';
  import { accounts, link } from '$lib/stores';
  import SignInConsole from './SignInConsole.svelte';
  import SignInSteps from './SignInSteps.svelte';

  const t = i18n.t;

  let view = $derived(accounts.view(link.account));
  let open = $derived(link.kind === 'again' && link.place === 'dialog' && view !== undefined);
  // Named as the Sign-in card names its button: a signed-out account signs in.
  let signedOut = $derived(view?.signIn === 'signedOut' || view?.signIn === 'needsSignIn');
</script>

<Dialog
  {open}
  title={t(signedOut ? 'account.signIn.action' : 'account.signIn.again')}
  size={link.state === 'console' ? 'terminal' : 'md'}
  onclose={(reason) => {
    if (reason !== 'outside' || !link.running) link.cancel();
  }}
  data-sign-in-again={link.account}
>
  {#if link.state === 'console'}
    <SignInConsole />
  {:else}
    {#if view}
      <div class="flex min-w-0 items-center gap-3">
        <AccountAvatar
          letter={accountLetter(view.profile.label)}
          color={view.profile.color}
          {...signOf(view)}
          size={34}
        />
        <span class="grid min-w-0">
          <CutText text={view.profile.label} />
          <CutText text={planText(view)} class="text-muted" />
        </span>
      </div>
    {/if}
    <CardList density="settings"><SignInSteps /></CardList>
  {/if}
  {#snippet actions()}
    <Button variant="ghost" data-safe onclick={() => link.cancel()}>{t('common.cancel')}</Button>
  {/snippet}
</Dialog>
