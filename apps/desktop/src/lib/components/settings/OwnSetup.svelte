<script lang="ts">
  // The question before a change of the user's own setup (stores/ownSetup.svelte.ts).
  import { ConfirmDialog } from '$lib/components/ui';
  import { READ_MS } from '$lib/gate.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { ownSetup } from '$lib/stores';

  const t = i18n.t;
  const program = t('ctx.program');
</script>

<ConfirmDialog
  open={ownSetup.asking !== null}
  title={t('ownSetup.title', { program })}
  text={t('ownSetup.text', { program })}
  confirm={{ label: t('ownSetup.change') }}
  settleMs={READ_MS}
  onconfirm={() => ownSetup.answer(true)}
  oncancel={() => ownSetup.answer(false)}
/>
