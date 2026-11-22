<script lang="ts">
  // Quitting with running sessions (docs/design/session-runtime.md "Exit", brief 6.6): the
  // core kept the window open and asks. Nothing reaches a session unless the user picks
  // "Stop them and quit"; Cancel (or closing this dialog) keeps everything running.
  import { onMount } from 'svelte';
  import { Button } from '$lib/components/ui/button/index.js';
  import * as Dialog from '$lib/components/ui/dialog/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { quit, type RunningSession } from '$lib/ipc/client';
  import { PILL_LABEL, sessionPill } from '$lib/sessions/state';

  const t = i18n.t;
  let sessions = $state.raw<RunningSession[] | null>(null);
  let stopping = $state(false);

  onMount(() => {
    let unlisten: (() => void) | undefined;
    let gone = false;
    quit
      .onRequested((running) => {
        if (!stopping) sessions = running;
      })
      .then((stop) => {
        if (gone) stop();
        else unlisten = stop;
      })
      .catch(() => {
        // Outside the app (tests, a plain browser page) there is no core to ask.
      });
    return () => {
      gone = true;
      unlisten?.();
    };
  });

  async function answer(stopSessions: boolean): Promise<void> {
    if (stopping) return;
    if (!stopSessions) {
      sessions = null;
      await quit.answer(false);
      return;
    }
    stopping = true;
    const result = await quit.answer(true);
    if (result.status === 'error') {
      stopping = false;
      sessions = null;
    }
  }
</script>

<Dialog.Root
  open={sessions !== null}
  onOpenChange={(open) => {
    if (!open) void answer(false);
  }}
>
  <Dialog.Content class="max-w-md" showCloseButton={!stopping}>
    <Dialog.Header>
      <Dialog.Title>{t('quit.title')}</Dialog.Title>
      <Dialog.Description>{t('quit.body')}</Dialog.Description>
    </Dialog.Header>
    {#if sessions}
      <ul class="flex max-h-56 flex-col gap-1 overflow-y-auto">
        {#each sessions as s (s.sessionId)}
          <li
            class="flex items-center gap-2 rounded-md border border-border bg-hover px-2.5 py-1.5 text-[12.5px]"
          >
            <span class="min-w-0 flex-1 truncate">{s.title || t('quit.untitled')}</span>
            <span class="shrink-0 text-muted-foreground">
              {t(PILL_LABEL[sessionPill({ status: s.status, running: true, exitCode: null })])}
            </span>
          </li>
        {/each}
      </ul>
    {/if}
    <Dialog.Footer>
      <Button variant="outline" disabled={stopping} onclick={() => void answer(false)}>
        {t('common.cancel')}
      </Button>
      <Button variant="destructive" disabled={stopping} onclick={() => void answer(true)}>
        {stopping ? t('quit.stopping') : t('quit.stop')}
      </Button>
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>
