<script lang="ts">
  // Delete… of an archived chat (docs/design/redesign/chat.md 2.15): the chat, its history and its
  // attachments leave Monolith on the click of Delete; its process and terminal end first. The CLI
  // keeps its own copy until its cleanup removes it. A failure stays in the dialog.
  import { ConfirmDialog } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { chatActions } from '$lib/stores';
  import { focusAfterLeaving } from '../focus';

  const t = i18n.t;
  let prompt = $derived(chatActions.deleting);
</script>

<ConfirmDialog
  open={prompt !== null}
  title={t('lifecycle.delete.title')}
  text={t('lifecycle.delete.text', { agent: t('line.agent') })}
  confirm={{ label: t('lifecycle.delete.confirm'), danger: true, busy: prompt?.busy === true }}
  onconfirm={() => void chatActions.confirmDelete().then((done) => done && focusAfterLeaving())}
  oncancel={() => chatActions.cancelDelete()}
>
  {#if prompt?.error}
    <p class="text-label text-error select-text" role="alert">
      {t('lifecycle.failed', { message: prompt.error.message })}
    </p>
  {/if}
</ConfirmDialog>
