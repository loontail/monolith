<script lang="ts">
  // Monolith's own question before a chat's Bypass, each time the opt-in is turned on: one band with
  // Bypass's sign, the question and one line, Cancel and Turn on; Cancel has the focus, so Enter and
  // Esc answer no. "Turn on" is the user's click once the band was on screen for its settle time,
  // which the button takes to come in: the chat's opt-in, then its pick of Bypass. When that applies
  // (a quiet chat restarts on the click, one at work after its answer) the mode's plate says. New
  // chat's (`sessionId` null) is the draft's: the chat its Send starts starts in Bypass. Any folder
  // may (the user's decision of 2026-11-24); where policy turns Bypass off the menu offers no row
  // that opens it.
  import { Button, Dialog } from '$lib/components/ui';
  import { ShieldOff } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import type { SessionId } from '$lib/runtime/types';

  let { sessionId }: { sessionId: SessionId | null } = $props();
  const t = i18n.t;
  /** How long the band is on screen before Turn on takes a click, and the time it takes to come in, ms. */
  const SETTLE = 700;
  let prompt = $derived(
    sessions.bypass.prompt !== null && sessions.bypass.prompt.sessionId === sessionId
      ? sessions.bypass.prompt
      : null,
  );
  let busy = $derived(prompt?.busy === true);
</script>

{#snippet line()}
  {#if prompt?.error}
    <span class="text-error select-text" role="alert">
      {t('bypass.dialog.error', { message: prompt.error.message })}
    </span>
  {:else}
    {t('bypass.dialog.line')}
  {/if}
{/snippet}

<Dialog
  open={prompt !== null}
  title={t('bypass.dialog.title')}
  description={line}
  kind="alert"
  initialFocus="safe"
  settleMs={SETTLE}
  {busy}
  onclose={() => sessions.bypass.cancel()}
  data-bypass-dialog
>
  {#snippet sign()}
    <span
      class="grid size-9 shrink-0 place-items-center rounded-md bg-attention-soft text-attention"
      aria-hidden="true"
    >
      <ShieldOff size={18} />
    </span>
  {/snippet}
  {#snippet actions(gate)}
    <Button variant="ghost" data-safe disabled={busy} onclick={() => sessions.bypass.cancel()}>
      {t('ui.cancel')}
    </Button>
    <!-- Until it settled it comes in instead of standing grey, and takes no click. -->
    <Button
      variant="softDanger"
      {busy}
      aria-disabled={gate.armed ? undefined : 'true'}
      class={gate.armed ? undefined : 'animate-in fade-in-0'}
      style={gate.armed ? undefined : `--tw-animation-duration: ${SETTLE}ms`}
      onclick={(e: MouseEvent) => {
        if (gate.armed && gate.takes(e)) void sessions.bypass.confirm();
      }}
      data-bypass-confirm
    >
      {t('bypass.dialog.confirm')}
    </Button>
  {/snippet}
</Dialog>
