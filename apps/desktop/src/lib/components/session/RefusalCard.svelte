<script lang="ts">
  // Why a chat could not start (docs/design/ui-sessions.md 5): the exact reason from the
  // runtime and at most one action, which only runs on the user's click. Never an offer to
  // use another account (hard constraint 5): the profile cap's refusal names and stops only
  // chats of the same account (BT-10), and a chat whose sign-in changed names its own
  // account and offers nothing (T10; W3-04 wording).
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import RotateCw from '@lucide/svelte/icons/rotate-cw';
  import Square from '@lucide/svelte/icons/square';
  import SquareTerminal from '@lucide/svelte/icons/square-terminal';
  import UserCheck from '@lucide/svelte/icons/user-check';
  import X from '@lucide/svelte/icons/x';
  import { Button } from '$lib/components/ui/button/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { CommandError, IdleChat, SessionId } from '$lib/runtime/types';
  import { refusalOf } from '$lib/sessions/state';
  import { accounts, cli, sessions } from '$lib/stores';
  import { cn } from '$lib/utils';
  import CapRefusal from './CapRefusal.svelte';

  let {
    error,
    busy = false,
    chat = null,
    account: accountOverride,
    idle: idleOverride,
    onSignIn,
    onRetry,
    onOpenCli,
    onDismiss,
    class: className,
  }: {
    error: CommandError;
    busy?: boolean;
    /** The open chat whose send was refused; null for the home composer's start. */
    chat?: SessionId | null;
    /** The cap's account label and idle chats when the caller has them (else the stores). */
    account?: string | null;
    idle?: IdleChat[] | null;
    onSignIn?: () => void;
    onRetry?: () => void;
    onOpenCli?: () => void;
    onDismiss?: () => void;
    class?: string;
  } = $props();

  const t = i18n.t;
  let refusal = $derived(refusalOf(error));

  // The profile cap: the refused launch's account, its label, its idle chats (a read). A
  // changed sign-in names the chat's own account (its label only).
  let named = $derived(refusal.kind === 'cap' || refusal.kind === 'chatIdentity');
  let profileId = $derived(
    !named ? null : chat ? sessions.profileOf(chat) : (sessions.home.refused?.profileId ?? null),
  );
  let account = $derived(
    accountOverride !== undefined
      ? accountOverride
      : profileId
        ? (accounts.view(profileId)?.profile.label ?? null)
        : null,
  );
  let loaded = $state<IdleChat[] | null>(null);
  $effect(() => {
    if (idleOverride !== undefined || !profileId || refusal.kind !== 'cap') return;
    const id = profileId;
    loaded = null;
    void sessions.idleChats(id).then((r) => {
      if (profileId === id) loaded = r.status === 'ok' ? r.data : [];
    });
  });
  let idle = $derived(idleOverride !== undefined ? idleOverride : loaded);
  let stopping = $derived(busy || (chat ? sessions.get(chat)?.pending === 'stopIdle' : sessions.starting));

  function stopIdle(ids: SessionId[]): void {
    if (chat && profileId) void sessions.stopIdleAndSend(chat, profileId, ids);
    else if (!chat) void sessions.stopIdleAndStart(ids);
  }
</script>

<div
  class={cn(
    'relative flex items-start gap-3.5 rounded-xl border border-border bg-card px-4 py-3.5',
    className,
  )}
  role="alert"
  data-refusal={refusal.kind}
>
  <span
    class="grid size-9 shrink-0 place-items-center rounded-lg border border-state-error/30 bg-state-error/10 text-state-error"
  >
    <CircleAlert class="size-4" />
  </span>
  <div class="min-w-0 flex-1">
    <p class="pr-6 text-[13.5px] leading-5 font-medium text-foreground">
      {refusal.kind === 'chatIdentity' && account
        ? t('refusal.chatIdentity.titleNamed', { account })
        : t(refusal.title)}
    </p>
    <p class="mt-0.5 text-[12.5px] leading-5 text-muted-foreground">
      {#if refusal.kind === 'cap'}
        {account ? t('refusal.cap.body', { account }) : t('refusal.cap.bodyNoAccount')}
      {:else if refusal.kind === 'chatIdentity' && account}
        {t('refusal.chatIdentity.bodyNamed', { account })}
      {:else}
        {t(refusal.body)}
      {/if}
    </p>
    {#if refusal.kind === 'cap'}
      <CapRefusal {account} chats={idle} busy={stopping} onStop={stopIdle} />
    {/if}
    {#if refusal.kind === 'belowGate' && cli.info}
      <dl class="mt-2 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-0.5 text-[12.5px]">
        <dt class="text-muted-foreground">{t('cli.installed')}</dt>
        <dd class="font-mono text-foreground select-text">{cli.info.version ?? t('cli.unknownVersion')}</dd>
        <dt class="text-muted-foreground">{t('cli.required')}</dt>
        <dd class="font-mono text-foreground select-text">{t('cli.atLeast', { version: cli.info.gate })}</dd>
      </dl>
    {/if}
    {#if refusal.detail && refusal.kind !== 'runtimeMissing' && refusal.kind !== 'cap' && refusal.kind !== 'backgroundWork'}
      <p
        class="mt-2 rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-[11.5px] leading-[1.55] break-words text-body select-text"
      >
        {refusal.detail}
      </p>
    {/if}
    {#if refusal.action}
      <div class="mt-3 flex gap-2">
        {#if refusal.action === 'signIn' && onSignIn}
          <Button size="sm" disabled={busy} onclick={onSignIn}>
            <UserCheck />{t('refusal.action.signIn')}
          </Button>
        {:else if refusal.action === 'retry' && onRetry}
          <Button size="sm" variant="outline" disabled={busy} onclick={onRetry}>
            <RotateCw />{t('refusal.action.retry')}
          </Button>
        {:else if refusal.action === 'openCli' && onOpenCli}
          <Button size="sm" variant="outline" onclick={onOpenCli}>
            <SquareTerminal />{t('refusal.action.openCli')}
          </Button>
        {:else if refusal.action === 'stop' && chat}
          <!-- BT-14: the confirm lists what ends, then the process ends (W2-10). -->
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onclick={() => sessions.endBackgroundWork(chat)}
          >
            <Square />{t('refusal.action.stop')}
          </Button>
        {/if}
      </div>
    {/if}
  </div>
  {#if onDismiss}
    <button
      type="button"
      class="absolute top-2.5 right-2.5 grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-hover hover:text-foreground"
      aria-label={t('common.dismiss')}
      onclick={onDismiss}
    >
      <X class="size-3.5" />
    </button>
  {/if}
</div>
