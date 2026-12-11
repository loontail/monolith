<script lang="ts">
  // The settings do not outlive this run, and why can be read in the logs.
  import { Button, CardList, SettingRow } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import { openLogs } from './calls';

  const t = i18n.t;
</script>

<CardList density="settings" data-settings-memory>
  <SettingRow label={t('settings.state.memory')}>
    <Button variant="ghost" size="sm" onclick={() => void openLogs()}>
      {t('settings.state.openLogs')}
    </Button>
  </SettingRow>
</CardList>
