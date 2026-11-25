<script lang="ts">
  // Settings, Editor and terminal: the language servers and the shell as they were, in the new window,
  // until AS-4 draws the page.
  import { i18n } from '$lib/i18n/index.svelte';
  import LanguagesSection from '../languages/LanguagesSection.svelte';
  import SettingsPage from '../SettingsPage.svelte';
  import TerminalSection from '../TerminalSection.svelte';

  const t = i18n.t;
</script>

<SettingsPage title={t('settings.nav.editor')}>
  <div class="min-w-0"><LanguagesSection /></div>
  <div class="min-w-0" data-setting-row="shell"><TerminalSection /></div>
</SettingsPage>
