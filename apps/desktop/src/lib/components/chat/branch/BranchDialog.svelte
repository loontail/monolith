<script lang="ts">
  // Branch chat (W3-12; docs/design/chat-structured.md 20): what the branch is (a new chat of
  // this same account with this chat's history; this chat stays as it is), what does not carry
  // (approvals given in this chat), and an optional first message. Branch starts the new chat
  // on that click and sends the message on the same click only when one was typed (C4). The
  // account is named, never offered (C5). Cancel does nothing.
  import GitFork from '@lucide/svelte/icons/git-fork';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import { Button } from '$lib/components/ui/button/index.js';
  import * as Dialog from '$lib/components/ui/dialog/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { refusalOf } from '$lib/sessions/state';
  import { chatActions } from '$lib/stores';

  const t = i18n.t;
  let prompt = $derived(chatActions.branching);
  let title = $derived(prompt?.title.trim() || t('branch.dialog.untitled'));
  let sends = $derived((prompt?.text.trim() ?? '') !== '');
  let refusal = $derived(prompt?.error ? refusalOf(prompt.error) : null);

  function onkeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void chatActions.confirmBranch();
    }
  }
</script>

<Dialog.Root
  open={prompt !== null}
  onOpenChange={(next) => {
    if (!next) chatActions.cancelBranch();
  }}
>
  <Dialog.Content class="sm:max-w-[500px]" data-branch-dialog>
    {#if prompt}
      <div class="flex items-start gap-3.5">
        <span
          class="grid size-10 shrink-0 place-items-center rounded-xl border border-border-strong bg-hover text-foreground"
        >
          <GitFork class="size-[18px]" />
        </span>
        <div class="min-w-0 flex-1">
          <Dialog.Title class="break-words">{t('branch.dialog.title', { title })}</Dialog.Title>
          <Dialog.Description class="mt-2">{t('branch.dialog.body')}</Dialog.Description>
          <ul class="mt-2 flex flex-col gap-1 text-[13px] leading-5 text-muted-foreground">
            {#if prompt.fromItem}<li>{t('branch.dialog.here')}</li>{/if}
            {#if prompt.terminal}<li>{t('branch.dialog.terminal')}</li>{/if}
            <li data-branch-account>{t('branch.dialog.account', { account: prompt.account })}</li>
            <li>{t('branch.dialog.approvals')}</li>
          </ul>
        </div>
      </div>
      <label class="mt-1 flex flex-col gap-1.5 text-[12.5px] text-muted-foreground">
        {t('branch.dialog.message')}
        <textarea
          class="min-h-[84px] resize-y rounded-lg border border-border-strong bg-input px-3 py-2 text-[13.5px] leading-5 text-foreground outline-none placeholder:text-faint focus-visible:border-ring disabled:opacity-60"
          placeholder={t('branch.dialog.placeholder')}
          maxlength={262144}
          disabled={prompt.busy}
          value={prompt.text}
          oninput={(e) => chatActions.editBranch(e.currentTarget.value)}
          {onkeydown}></textarea>
      </label>
      {#if sends}
        <p class="text-[12px] leading-4 text-muted-foreground" data-branch-sends>
          {t('branch.dialog.sends')}
        </p>
      {/if}
      {#if refusal}
        <div class="rounded-lg border border-border bg-card px-3 py-2 text-[12.5px] leading-5" role="alert">
          <p class="font-medium text-foreground">{t(refusal.title)}</p>
          <p class="text-muted-foreground">{t(refusal.body)}</p>
          <p class="mt-1 text-faint select-text">{refusal.detail}</p>
        </div>
      {/if}
      <Dialog.Footer>
        <Button variant="outline" disabled={prompt.busy} onclick={() => chatActions.cancelBranch()}>
          {t('branch.cancel')}
        </Button>
        <Button disabled={prompt.busy} onclick={() => void chatActions.confirmBranch()} data-branch-confirm>
          {#if prompt.busy}
            <LoaderCircle class="animate-spin" />{t('branch.dialog.busy')}
          {:else}
            {sends ? t('branch.dialog.confirmSend') : t('branch.dialog.confirm')}
          {/if}
        </Button>
      </Dialog.Footer>
    {/if}
  </Dialog.Content>
</Dialog.Root>
