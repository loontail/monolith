<script lang="ts">
  // Delete… (W3-08): the chat, its history and its attachments leave Monolith on the click
  // of Delete; Claude Code's own transcript follows its own retention, which the dialog says.
  // A running chat is stopped first. Cancel does nothing.
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
  import { Button } from '$lib/components/ui/button/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { chatActions } from '$lib/stores';

  const t = i18n.t;
  let prompt = $derived(chatActions.deleting);
  let title = $derived(prompt?.title.trim() || t('lifecycle.delete.untitled'));
</script>

<AlertDialog.Root
  open={prompt !== null}
  onOpenChange={(next) => {
    if (!next) chatActions.cancelDelete();
  }}
>
  <AlertDialog.Content class="sm:max-w-[480px]" data-delete-chat>
    {#if prompt}
      <div class="flex items-start gap-3.5">
        <span
          class="grid size-10 shrink-0 place-items-center rounded-xl border border-border-strong bg-hover text-state-error"
        >
          <Trash2 class="size-[18px]" />
        </span>
        <div class="min-w-0 flex-1">
          <AlertDialog.Title class="break-words">{t('lifecycle.delete.title', { title })}</AlertDialog.Title>
          <AlertDialog.Description class="mt-2">{t('lifecycle.delete.body')}</AlertDialog.Description>
          <p class="mt-2 text-[13px] leading-5 text-muted-foreground">{t('lifecycle.delete.transcript')}</p>
          {#if prompt.running}
            <p class="mt-2 text-[13px] leading-5 text-state-attention" role="status">
              {t('lifecycle.delete.running')}
            </p>
          {/if}
          {#if prompt.error}
            <p class="mt-2 text-[13px] leading-5 text-state-error select-text" role="alert">
              {t('lifecycle.failed', { message: prompt.error.message })}
            </p>
          {/if}
        </div>
      </div>
      <AlertDialog.Footer>
        <Button variant="outline" disabled={prompt.busy} onclick={() => chatActions.cancelDelete()}>
          {t('lifecycle.cancel')}
        </Button>
        <Button variant="destructive" disabled={prompt.busy} onclick={() => void chatActions.confirmDelete()}>
          {#if prompt.busy}
            <LoaderCircle class="animate-spin" />{t('lifecycle.delete.busy')}
          {:else}
            {t('lifecycle.delete.confirm')}
          {/if}
        </Button>
      </AlertDialog.Footer>
    {/if}
  </AlertDialog.Content>
</AlertDialog.Root>
