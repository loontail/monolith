<script lang="ts">
  // The account Tools and Permissions are about (context-tools.md 2.7). It only picks.
  import { AccountAvatar, Select, type Choice } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { initials } from '$lib/identity';
  import { accounts, settingsAccount } from '$lib/stores';

  const t = i18n.t;

  let choices = $derived(accounts.live.map(({ profile }) => ({ value: profile.id, label: profile.label })));
  let current = $derived(settingsAccount.current);
</script>

{#snippet letter(account: Choice)}
  <AccountAvatar
    letter={initials(account.label)}
    color={accounts.view(account.value)?.profile.color ?? ''}
    size={18}
  />
{/snippet}

{#if current}
  <Select
    value={current.profile.id}
    label={t('tools.account')}
    items={choices}
    mark={letter}
    onchange={(id) => settingsAccount.pick(id)}
    data-settings-account
  />
{/if}
