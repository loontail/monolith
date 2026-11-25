<script lang="ts">
  // The account Tools and Permissions are about (context-tools.md 2.7). It only picks. Each account has
  // the letter of its short name (accounts-settings.md 2.10).
  import { letter } from '$lib/accounts/names';
  import { AccountAvatar, Select, type Choice } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { accounts, settingsAccount } from '$lib/stores';

  const t = i18n.t;

  let choices = $derived(accounts.live.map(({ profile }) => ({ value: profile.id, label: profile.label })));
  let current = $derived(settingsAccount.current);
</script>

{#snippet mark(account: Choice)}
  {@const view = accounts.live.find((v) => v.profile.id === account.value)}
  <AccountAvatar
    letter={view ? letter(view, accounts.live) : '?'}
    color={view?.profile.color ?? ''}
    size={18}
  />
{/snippet}

{#if current}
  <Select
    value={current.profile.id}
    label={t('tools.account')}
    items={choices}
    {mark}
    onchange={(id) => settingsAccount.pick(id)}
    data-settings-account
  />
{/if}
