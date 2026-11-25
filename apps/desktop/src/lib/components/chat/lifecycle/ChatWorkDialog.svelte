<script lang="ts">
  // Before an action stops work (docs/design/redesign/chat.md 2.14, 2.15): "Stop and archive?" and
  // "Stop and open in the terminal?" list what would stop (the turn, the agents and commands in the
  // background, the chat's terminal); nothing stops before the button.
  import { CardList, ConfirmDialog, ItemRow } from '$lib/components/ui';
  import type { ChatWork } from '$lib/chat/menu';
  import { i18n } from '$lib/i18n/index.svelte';
  import { chatActions } from '$lib/stores';

  const t = i18n.t;
  let prompt = $derived(chatActions.asking);
  let archive = $derived(prompt?.action === 'archive');

  function titleOf(work: ChatWork): string {
    switch (work.kind) {
      case 'turn':
        return t('lifecycle.work.turn');
      case 'terminal':
        return t('lifecycle.work.terminal', { agent: t('line.agent') });
      case 'agent':
        return work.title ?? t('lifecycle.work.agent');
      case 'command':
        return work.title ?? t('lifecycle.work.command');
    }
  }
</script>

<ConfirmDialog
  open={prompt !== null}
  title={t(archive ? 'lifecycle.stopArchive.title' : 'lifecycle.stopTerminal.title')}
  confirm={{
    label: t(archive ? 'lifecycle.stopArchive.confirm' : 'lifecycle.stopTerminal.confirm'),
    danger: true,
    busy: prompt?.busy === true,
  }}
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
