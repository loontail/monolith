<script lang="ts">
  // Monolith's own question before a chat's Bypass, each time its opt-in is turned on (hard constraint
  // 7): a small panel over the permission plate, where Bypass was picked, as every menu opens at what
  // opens it; not a dialog over the page.
  // Bypass's amber sign, the question and one line, Cancel and Turn on. Cancel has the focus, so Enter
  // and Esc answer no, and the focus goes back to the plate. "Turn on" is the user's own single click
  // once the panel was on screen for its settle time, which the button takes to come in: the chat's
  // opt-in, then its pick of Bypass. New chat's (`sessionId` null) is the draft's: the chat its Send
  // starts starts with the opt-in. A refusal (policy, a removed worktree) stays in the panel, with the
  // runtime's reason.
  import { untrack } from 'svelte';
  import { Button, Popover } from '$lib/components/ui';
  import { ShieldOff } from '$lib/components/ui/icons';
  import { Gate, READ_MS } from '$lib/gate.svelte';
  import { POP_WIDTH } from '$lib/sizes';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import type { SessionId } from '$lib/runtime/types';

  let {
    sessionId,
    anchor,
  }: {
    sessionId: SessionId | null;
    /** The permission plate it stands at. */
    anchor: HTMLElement | null;
  } = $props();
  const t = i18n.t;

  let prompt = $derived(
    sessions.bypass.prompt !== null && sessions.bypass.prompt.sessionId === sessionId
      ? sessions.bypass.prompt
      : null,
  );
  let open = $derived(prompt !== null && anchor !== null);
  let busy = $derived(prompt?.busy === true);

  const gate = new Gate(READ_MS);
  $effect(() => {
    if (!open) return;
    untrack(() => gate.show());
    return () => gate.hide();
  });
</script>

<Popover.Root bind:open={() => open, (next) => !next && sessions.bypass.cancel()}>
  <Popover.Content
    over={() => anchor?.getBoundingClientRect() ?? new DOMRect()}
    width={POP_WIDTH.md}
    pad="info"
    side="top"
    align="start"
    label={t('bypass.dialog.title')}
    data-bypass-confirm-panel
  >
    <div class="flex gap-3">
      <span
        class="grid size-8 shrink-0 place-items-center rounded-md bg-attention-soft text-attention"
        aria-hidden="true"
      >
        <ShieldOff size={16} />
      </span>
      <div class="flex min-w-0 flex-col gap-1">
        <p class="font-semibold text-fg">{t('bypass.dialog.title')}</p>
        {#if prompt?.error}
          <p class="text-error select-text" role="alert">
            {t('bypass.dialog.error', { message: prompt.error.message })}
          </p>
        {:else}
          <p class="text-muted">{t('bypass.dialog.line')}</p>
        {/if}
      </div>
    </div>
    <div class="mt-3 flex justify-end gap-2">
      <Button variant="ghost" size="sm" data-safe disabled={busy} onclick={() => sessions.bypass.cancel()}>
        {t('ui.cancel')}
      </Button>
      <!-- Until it settled it comes in instead of standing grey, and takes no click. -->
      <Button
        variant="softDanger"
        size="sm"
        {busy}
        aria-disabled={gate.armed ? undefined : 'true'}
        class={gate.armed ? undefined : 'animate-in fade-in-0'}
        style={gate.armed ? undefined : `--tw-animation-duration: ${READ_MS}ms`}
        onclick={(e: MouseEvent) => {
          if (gate.armed && gate.takes(e)) void sessions.bypass.confirm();
        }}
        data-bypass-confirm
      >
        {t('bypass.dialog.confirm')}
      </Button>
    </div>
  </Popover.Content>
</Popover.Root>
