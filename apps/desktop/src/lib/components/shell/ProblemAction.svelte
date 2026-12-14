<script lang="ts">
  // The one thing a problem of the app offers (`stores/problems`): the logs' folder in Explorer,
  // everything the core did not answer read again, or the settings that were not saved saved again.
  import { Button } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app, settings } from '$lib/stores';
  import type { ProblemAction } from '$lib/stores/problems.svelte';
  import { openLogs } from './actions';
  import { readAgain } from './start';

  interface Props {
    action: ProblemAction | null;
    size: 'strip' | 'sm';
    variant: 'quiet' | 'ghost';
  }

  let { action, size, variant }: Props = $props();
  const t = i18n.t;

  let saving = $state(false);

  async function save(): Promise<void> {
    saving = true;
    try {
      await settings.retry();
    } finally {
      saving = false;
    }
  }
</script>

{#if action === 'logs'}
  <Button {size} {variant} onclick={() => void openLogs()}>{t('shell.command.openLogs')}</Button>
{:else if action === 'again'}
  <Button {size} {variant} busy={app.loading} onclick={() => void readAgain()}>{t('ui.tryAgain')}</Button>
{:else if action === 'save'}
  <Button {size} {variant} busy={saving} onclick={() => void save()}>{t('ui.tryAgain')}</Button>
{/if}
