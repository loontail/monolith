<script lang="ts">
  // The question before the user's own setup is changed, one for the app.
  import { ConfirmDialog } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import { ownSetup } from '$lib/stores';

  const t = i18n.t;
  let program = $derived(t('settings.about.program.claude'));
</script>

<ConfirmDialog
  open={ownSetup.asking !== null}
  title={t('tools.ownSetup.title', { program })}
  text={t('tools.ownSetup.text', { program })}
  confirm={{ label: t('tools.ownSetup.change') }}
  settleMs={700}
  onconfirm={() => ownSetup.answer(true)}
  oncancel={() => ownSetup.answer(false)}
/>
