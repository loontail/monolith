<script lang="ts">
  // Settings, the section of an area that is not drawn anew yet: what it had, in the new window.
  import { i18n } from '$lib/i18n/index.svelte';
  import PermissionsSection from '../../permissions/PermissionsSection.svelte';
  import SettingsPage from '../SettingsPage.svelte';

  const t = i18n.t;
</script>

<SettingsPage title={t('settings.nav.permissions')}>
  <div class="min-w-0"><PermissionsSection /></div>
</SettingsPage>
