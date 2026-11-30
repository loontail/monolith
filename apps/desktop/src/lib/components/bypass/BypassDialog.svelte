<script lang="ts">
  // Monolith's own question before a chat's Bypass: what
  // changes, in four lines, each time the opt-in is turned on; Cancel has the focus. "Turn on" is the
  // user's click, after the dialog was on screen for its settle time: the chat's opt-in, then its pick
  // of Bypass. Its last line says when that applies: a quiet chat restarts on the click, one at work
  // after its answer. New chat's (`sessionId` null) is the draft's: the chat its Send starts starts
  // in Bypass. Any folder may (the user's decision of 2026-11-24).
  import { Button, Dialog } from '$lib/components/ui';
  import { DIALOG_POINTS, dialogWhen } from '$lib/bypass/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import type { SessionId } from '$lib/runtime/types';

  let { sessionId }: { sessionId: SessionId | null } = $props();
  const t = i18n.t;
  let prompt = $derived(
    sessions.bypass.prompt !== null && sessions.bypass.prompt.sessionId === sessionId
      ? sessions.bypass.prompt
      : null,
  );
  let busy = $derived(prompt?.busy === true);
  let chat = $derived(sessionId === null ? null : sessions.get(sessionId));
  let points = $derived([
    ...DIALOG_POINTS,
    dialogWhen(sessionId === null ? null : (chat ?? { running: false, state: null })),
  ]);
</script>

<Dialog
  open={prompt !== null}
  title={t('bypass.dialog.title')}
  size="sm"
  kind="alert"
  initialFocus="safe"
  settleMs={700}
  {busy}
  onclose={() => sessions.bypass.cancel()}
  data-bypass-dialog
>
  <ul class="grid gap-1.5 pl-5 [list-style:disc]">
    {#each points as point (point)}
      <li data-bypass-point={point}>{t(point)}</li>
    {/each}
  </ul>
  {#if prompt?.error}
    <p class="text-label text-error select-text" role="alert">
      {t('bypass.dialog.error', { message: prompt.error.message })}
    </p>
  {/if}
  {#snippet actions(gate)}
    <Button variant="ghost" data-safe disabled={busy} onclick={() => sessions.bypass.cancel()}>
      {t('ui.cancel')}
    </Button>
    <Button
      variant="softDanger"
      {busy}
      disabled={!gate.armed}
      onclick={(e: MouseEvent) => {
        if (gate.takes(e)) void sessions.bypass.confirm();
      }}
      data-bypass-confirm
    >
      {t('bypass.dialog.confirm')}
    </Button>
  {/snippet}
</Dialog>
