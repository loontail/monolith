<script lang="ts">
  // Settings, AI accounts: what the section had, in the new window, until AS-2 draws its page.
  import { i18n } from '$lib/i18n/index.svelte';
  import { accounts, ui } from '$lib/stores';
  import AccountsSection from '../../accounts/AccountsSection.svelte';
  import SettingsPage from '../SettingsPage.svelte';

  const t = i18n.t;

  // Opened to link an account.
  $effect(() => {
    if (ui.settings.focus?.dialog !== 'linkAccount') return;
    ui.focusTaken();
    if (accounts.canAdd) accounts.openAdd();
  });
</script>

<SettingsPage title={t('settings.nav.aiAccounts')}>
  <div class="min-w-0"><AccountsSection /></div>
</SettingsPage>
