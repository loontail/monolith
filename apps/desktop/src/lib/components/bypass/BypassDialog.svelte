<script lang="ts">
  // Monolith's own confirmation before a chat's bypass opt-in (W3-03, ADR 0011; brief 3.7;
  // amendments CLM-17, SET-58/59). It opens each time the user turns the opt-in on, from the
  // mode menu's "Set up…", and says what changes; Cancel has the focus. "Turn on bypass" is
  // the user's click: the chat's opt-in, then its pick of Bypass. `claude -p` shows no
  // warning of its own, so this dialog is the only per-chat confirmation (C4). Any folder
  // may opt in (the user's decision of 2026-11-24); a chat outside a worktree also reads one
  // line that recommends a worktree chat, which works on a copy (W3-03b).
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import ShieldOff from '@lucide/svelte/icons/shield-off';
  import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
  import { Button } from '$lib/components/ui/button/index.js';
  import { DIALOG_POINTS, DIALOG_RESTART, DIALOG_WORKTREE } from '$lib/bypass/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app, sessions } from '$lib/stores';
  import type { SessionId } from '$lib/runtime/types';

  let { sessionId }: { sessionId: SessionId } = $props();
  const t = i18n.t;
  let prompt = $derived(sessions.bypass.prompt?.sessionId === sessionId ? sessions.bypass.prompt : null);
  let cancel = $state<HTMLButtonElement | null>(null);
  let inWorktree = $derived(Boolean(app.chat(sessionId)?.session.worktreeId));
</script>

<AlertDialog.Root
  open={prompt !== null}
  onOpenChange={(next) => {
    if (!next) sessions.bypass.cancel();
  }}
>
  <AlertDialog.Content
    class="grid-cols-[minmax(0,1fr)] gap-0 p-0 sm:max-w-[520px]"
    data-bypass-dialog
    onOpenAutoFocus={(e) => {
      e.preventDefault();
      cancel?.focus();
    }}
  >
    {#if prompt}
      <div class="flex items-start gap-3.5 px-6 pt-6 pb-4">
        <span
          class="grid size-10 shrink-0 place-items-center rounded-xl border border-state-error/60 text-state-error"
          aria-hidden="true"
        >
          <ShieldOff class="size-[18px]" />
        </span>
        <div class="min-w-0 flex-1">
          <AlertDialog.Title>{t('bypass.dialog.title')}</AlertDialog.Title>
          <AlertDialog.Description class="mt-1.5">{t('bypass.dialog.lead')}</AlertDialog.Description>
        </div>
      </div>

      <ul class="mx-6 flex flex-col gap-2 rounded-lg border border-border bg-background/60 px-4 py-3.5">
        {#each DIALOG_POINTS as point (point)}
          <li class="flex gap-2.5 text-[12.5px] leading-[18px] text-body" data-bypass-point={point}>
            <span class="mt-[7px] size-1 shrink-0 rounded-full bg-muted-foreground" aria-hidden="true"></span>
            <span>{t(point)}</span>
          </li>
        {/each}
      </ul>

      {#if !inWorktree}
        <p class="mx-6 mt-3 text-[12.5px] leading-[18px] text-muted-foreground" data-bypass-worktree>
          {t(DIALOG_WORKTREE)}
        </p>
      {/if}
      <p class="mx-6 mt-3.5 text-[12.5px] leading-[18px] text-foreground" data-bypass-restart>
        {t(DIALOG_RESTART)}
      </p>
      {#if prompt.error}
        <p class="mx-6 mt-3 text-[12.5px] text-state-error select-text" role="alert">
          {t('bypass.dialog.error', { message: prompt.error.message })}
        </p>
      {/if}

      <div class="flex items-center justify-end gap-2 px-6 pt-5 pb-5">
        <AlertDialog.Cancel bind:ref={cancel} disabled={prompt.busy}>{t('common.cancel')}</AlertDialog.Cancel>
        <Button
          variant="outline"
          class="border-state-error/70 text-foreground hover:border-state-error hover:bg-state-error/10"
          disabled={prompt.busy}
          data-bypass-confirm
          onclick={() => void sessions.bypass.confirm()}
        >
          {#if prompt.busy}<LoaderCircle class="animate-spin" />{:else}<ShieldOff
              class="text-state-error"
            />{/if}
          {t('bypass.dialog.confirm')}
        </Button>
      </div>
    {/if}
  </AlertDialog.Content>
</AlertDialog.Root>
