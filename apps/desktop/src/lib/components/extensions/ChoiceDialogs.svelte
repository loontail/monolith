<script lang="ts">
  // The two questions a per-chat choice may raise (W3-02b; docs/design/extensions.md
  // "Per-chat choices"), each answered only by the user's click (C4):
  //
  // - **Held reload.** Turning a plugin off or on reloads the chat's plugins, and Claude Code
  //   held that reload because it would re-read the conversation without its prompt cache.
  //   "Apply now" reloads (the next message re-reads the conversation without cache); "At the
  //   next start" leaves the change for the chat's next start.
  // - **Restart.** Agents, the output style and account connectors change only when Claude
  //   Code starts: "Restart now" ends the chat's process and resumes the conversation in a new
  //   one with the choices. The dialog says approvals given in this chat will be asked again
  //   (L21).
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import { Button } from '$lib/components/ui/button/index.js';
  import * as Dialog from '$lib/components/ui/dialog/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';

  let { session }: { session: LiveSession } = $props();
  const t = i18n.t;

  let part = $derived(session.parts.extensions);
  let held = $derived(part.held);
  let error = $derived(part.choiceError);
  let busy = $derived(part.working !== null);
</script>

<Dialog.Root
  open={held !== null}
  onOpenChange={(next) => {
    if (!next) void sessions.extensions.answerHeld(session, false);
  }}
>
  <Dialog.Content class="sm:max-w-[480px]" data-held-reload>
    <Dialog.Header>
      <Dialog.Title>{t('extensions.held.title')}</Dialog.Title>
      <Dialog.Description>{t('extensions.held.body')}</Dialog.Description>
    </Dialog.Header>
    {#if held}
      <div class="flex flex-col gap-1 text-[12.5px] leading-5 text-body" data-held-impact>
        {#if held.serversRemoved.length > 0}
          <p>{t('extensions.held.removed', { names: held.serversRemoved.join(', ') })}</p>
        {/if}
        {#if held.serversAdded.length > 0}
          <p>{t('extensions.held.added', { names: held.serversAdded.join(', ') })}</p>
        {/if}
        {#if held.lspToolChange}<p>{t('extensions.held.lsp')}</p>{/if}
      </div>
    {/if}
    {#if error && part.working === null && held}
      <p class="flex items-start gap-1.5 text-[12.5px] text-state-error" role="alert">
        <CircleAlert class="mt-0.5 size-3.5 shrink-0" />{error.message || error.code || error.kind}
      </p>
    {/if}
    <Dialog.Footer class="flex-col gap-2 sm:flex-col sm:items-stretch">
      <Button
        size="sm"
        disabled={busy}
        onclick={() => void sessions.extensions.answerHeld(session, true)}
        data-held-now
      >
        {#if part.working === 'plugins'}<LoaderCircle class="size-3.5 animate-spin" />{/if}
        {t('extensions.held.now')}
      </Button>
      <Button
        variant="outline"
        size="sm"
        disabled={busy}
        onclick={() => void sessions.extensions.answerHeld(session, false)}
        data-held-later
      >
        {t('extensions.held.later')}
      </Button>
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>

<Dialog.Root
  open={part.restartAsk}
  onOpenChange={(next) => {
    if (!next) part.restartAsk = false;
  }}
>
  <Dialog.Content class="sm:max-w-[460px]" data-restart-dialog>
    <Dialog.Header>
      <Dialog.Title>{t('extensions.restart.title')}</Dialog.Title>
      <Dialog.Description>{t('extensions.restart.body')}</Dialog.Description>
    </Dialog.Header>
    <p class="text-[12.5px] leading-5 font-medium text-foreground" data-restart-approvals>
      {t('extensions.restart.approvals')}
    </p>
    {#if error && part.restartAsk && part.working === null}
      <p class="flex items-start gap-1.5 text-[12.5px] text-state-error" role="alert">
        <CircleAlert class="mt-0.5 size-3.5 shrink-0" />
        {error.code === 'chatBusy' ? t('extensions.restart.busy') : error.message || error.code || error.kind}
      </p>
    {/if}
    <Dialog.Footer>
      <Button
        variant="outline"
        size="sm"
        disabled={busy}
        onclick={() => (part.restartAsk = false)}
        data-restart-later
      >
        {t('extensions.restart.later')}
      </Button>
      <Button
        size="sm"
        disabled={busy}
        onclick={() => void sessions.extensions.restart(session)}
        data-restart-now
      >
        {#if part.working === 'restart'}<LoaderCircle class="size-3.5 animate-spin" />{/if}
        {t('extensions.restart.now')}
      </Button>
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>
