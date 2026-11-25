<script lang="ts">
  // What is asked before an account is signed out, removed, signed in again while its chats run, or
  // taken as another person's (docs/design/redesign/accounts-settings.md 2.5). What stops is said; a
  // failure stays here with the reason, and the action is the way to try again.
  import { Button, Dialog } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { accounts } from '$lib/stores';

  const t = i18n.t;

  let asked = $derived(accounts.dialog);
  let view = $derived(accounts.view(asked?.id));
  let account = $derived(view?.profile.label ?? '');
  let running = $derived(view?.runningSessions ?? 0);
  let terminal = $derived(view?.isDefault === true);
  let danger = $derived(asked?.kind === 'signOut' || asked?.kind === 'remove');

  let title = $derived.by(() => {
    switch (asked?.kind) {
      case 'signOut':
        return t('account.signOut.title', { account });
      case 'remove':
        return t('account.remove.title', { account });
      case 'useIt':
        return t('account.useIt.title');
      default:
        return t('account.again.title', { account });
    }
  });

  let lines = $derived.by((): string[] => {
    switch (asked?.kind) {
      case 'signOut':
      case 'remove': {
        const what = asked.kind === 'signOut' ? t('account.signOut.text') : t('account.remove.text');
        const stops = running === 1 ? t('account.stops.one') : t('account.stops.many', { count: running });
        return [terminal ? t('account.remove.terminal') : what, ...(running > 0 ? [stops] : [])];
      }
      case 'useIt':
        return [t('account.useIt.text', { account })];
      case 'signInAgain': {
        const stops =
          running === 1
            ? t('account.again.one', { account })
            : t('account.again.many', { account, count: running });
        return [...(terminal ? [t('account.again.terminal')] : []), ...(running > 0 ? [stops] : [])];
      }
      default:
        return [];
    }
  });

  let action = $derived.by(() => {
    if (accounts.refused) return t('ui.tryAgain');
    switch (asked?.kind) {
      case 'signOut':
        return t('account.signOut');
      case 'remove':
        return t('account.remove');
      case 'useIt':
        return t('account.signIn.useIt');
      default:
        return running > 0 ? t('account.again.stop') : t('account.signIn.again');
    }
  });
</script>

<Dialog
  open={asked !== null && view !== undefined}
  {title}
  kind="alert"
  initialFocus={danger ? 'safe' : 'primary'}
  busy={accounts.busy}
  onclose={() => accounts.dismiss()}
  data-account-question={asked?.kind}
>
  <div class="grid gap-1.5">
    {#each lines as line (line)}<p>{line}</p>{/each}
    {#if accounts.refused}
      <p class="wrap-anywhere text-error select-text" role="alert">{accounts.refused.message}</p>
    {/if}
  </div>
  {#snippet actions()}
    <Button variant="ghost" data-safe disabled={accounts.busy} onclick={() => accounts.dismiss()}>
      {t('ui.cancel')}
    </Button>
    <Button
      variant={danger ? 'danger' : 'primary'}
      busy={accounts.busy}
      onclick={() => void accounts.confirm()}
      data-account-yes
    >
      {action}
    </Button>
  {/snippet}
</Dialog>
