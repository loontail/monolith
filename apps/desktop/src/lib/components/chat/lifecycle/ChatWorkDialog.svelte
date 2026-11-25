<script lang="ts">
  // Before Archive stops work (docs/design/redesign/chat.md 2.15): "Stop and archive?" lists what would
  // stop (the turn, the agents and commands in the background); nothing stops before the button.
  import { CardList, ConfirmDialog, ItemRow } from '$lib/components/ui';
  import type { ChatWork } from '$lib/chat/menu';
  import { i18n } from '$lib/i18n/index.svelte';
  import { chatActions } from '$lib/stores';

  const t = i18n.t;
  let prompt = $derived(chatActions.asking);

  function titleOf(work: ChatWork): string {
    switch (work.kind) {
      case 'turn':
        return t('lifecycle.work.turn');
      case 'agent':
        return work.title ?? t('lifecycle.work.agent');
      case 'command':
        return work.title ?? t('lifecycle.work.command');
    }
  }
</script>

<ConfirmDialog
  open={prompt !== null}
  title={t('lifecycle.stopArchive.title')}
  confirm={{ label: t('lifecycle.stopArchive.confirm'), danger: true, busy: prompt?.busy === true }}
  onconfirm={() => void chatActions.confirmAsking()}
  oncancel={() => chatActions.cancelAsking()}
>
  {#if prompt && prompt.work.length > 0}
    <CardList>
      {#each prompt.work as work (work.key)}<ItemRow size="one" title={titleOf(work)} />{/each}
    </CardList>
  {/if}
  {#if prompt?.error}
    <p class="text-label text-error select-text" role="alert">
      {t('lifecycle.failed', { message: prompt.error.message })}
    </p>
  {/if}
</ConfirmDialog>
