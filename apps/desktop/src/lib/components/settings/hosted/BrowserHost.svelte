<script lang="ts">
  // Settings, the section of an area that is not drawn anew yet: what it had, in the new window.
  import { i18n } from '$lib/i18n/index.svelte';
  import BrowserSection from '../../browser/BrowserSection.svelte';
  import SettingsPage from '../SettingsPage.svelte';

  const t = i18n.t;
</script>

<SettingsPage title={t('settings.nav.browser')}>
  <div class="min-w-0"><BrowserSection /></div>
</SettingsPage>
