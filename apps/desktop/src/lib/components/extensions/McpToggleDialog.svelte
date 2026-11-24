<script lang="ts">
  // A server's Turn off / Turn on in a chat on the adopted default login asks once more (D5,
  // W4-07): it goes to the running Claude Code (`mcp_toggle`), which may remember it in the user's
  // own setup. Nothing was sent before this question; "Change it" takes one click of the user, not
  // the rest of a double-click (gate.svelte.ts).
  import { Button } from '$lib/components/ui/button/index.js';
  import * as Dialog from '$lib/components/ui/dialog/index.js';
  import type { McpReads } from '$lib/extensions/reads';
  import { safeFocus, type UserEvent } from '$lib/gate.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';

  let { session, reads }: { session: LiveSession; reads: McpReads } = $props();
  const t = i18n.t;
  let ask = $derived(session.parts.extensions.toggleAsk);

  function close(): void {
    sessions.extensions.closeToggle(session);
  }

  async function change(event: UserEvent): Promise<void> {
    reads.after(await sessions.extensions.confirmToggle(session, event));
  }
</script>

<Dialog.Root
  open={ask !== null}
  onOpenChange={(next) => {
    if (!next) close();
  }}
>
  <Dialog.Content
    class="sm:max-w-[480px]"
    data-mcp-toggle-ask
    onInteractOutside={(e) => {
      // The second half of a double-click on the row's button must not close the question.
      e.preventDefault();
    }}
  >
    {#if ask}
      <Dialog.Header>
        <Dialog.Title>{t('library.own.title')}</Dialog.Title>
        <Dialog.Description>{t('library.own.body')} {t('library.own.detail')}</Dialog.Description>
      </Dialog.Header>
      <p class="text-[13px] leading-5 text-body" data-mcp-toggle-what>
        {t(ask.enabled ? 'extensions.toggleOwn.on' : 'extensions.toggleOwn.off', { server: ask.server })}
        {t('extensions.toggleOwn.kept')}
      </p>
      <Dialog.Footer>
        <div class="contents" use:safeFocus={'ownSetup'}>
          <Button variant="outline" size="sm" onclick={close} data-mcp-toggle-close data-safe>
            {t('extensions.signIn.cancel')}
          </Button>
          <Button
            variant="destructive"
            size="sm"
            disabled={!ask.gate.armed}
            onclick={(e) => void change(e)}
            data-own-setup-run
          >
            {t('library.own.run')}
          </Button>
        </div>
      </Dialog.Footer>
    {/if}
  </Dialog.Content>
</Dialog.Root>
