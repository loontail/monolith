<script lang="ts">
  // An unsaved new file that holds text closes: its text would be in no file.
  import { ConfirmDialog } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { files, untitled } from '$lib/workspace/files';
  import { tabTitle } from '../shell/registry';

  const t = i18n.t;
  let names = $derived(untitled.asking.map((tab) => tabTitle(tab)).join(', '));
</script>

<ConfirmDialog
  open={untitled.asking.length > 0 && files.prompt === null}
  title={t('shell.untitled.discardTitle')}
  text={t('shell.untitled.discardText', { names })}
  confirm={{ label: t('shell.untitled.discard'), danger: true }}
  onconfirm={() => untitled.answer(true)}
  oncancel={() => untitled.answer(false)}
/>
