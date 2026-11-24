<script lang="ts">
  // The status bar's accounts (W3-11; brief 8.2): each signed-in account with its own fullest
  // plan window (W3-05's record, `profile_plan_limits`, then its chats' live reports) and a
  // sign-in warning from 10 days before `loginExpiresAt` (B2 CLN-13), escalated once the
  // earlier date ("sign in again by") has passed. Accounts that are not signed in show as a
  // count. Each item names only its own account and offers no account action: a limit never
  // leads to another account (C5). Reading the record is a store read; nothing reaches a CLI.
  import KeyRound from '@lucide/svelte/icons/key-round';
  import {
    headlineWindow,
    loginExpiry,
    warns,
    windowShort,
    windowTone,
    type LoginExpiry,
  } from '$lib/attention/model';
  import type { RateLimit } from '$lib/chat/events';
  import { safeColor } from '$lib/chats';
  import * as Popover from '$lib/components/ui/popover/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProfileView } from '$lib/runtime/types';
  import { accounts, sessions, ui } from '$lib/stores';
  import { cn } from '$lib/utils';
  import AccountDetails from './AccountDetails.svelte';
  import StatusButton from './StatusButton.svelte';

  /** Accounts shown one by one; more read as "+N". */
  const SHOWN = 3;
  const t = i18n.t;
  const day = (ts: number) => new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

  // The expiry level and the reset figures follow the clock (display only).
  let now = $state(Date.now());
  $effect(() => {
    const timer = setInterval(() => (now = Date.now()), 60_000);
    return () => clearInterval(timer);
  });

  let signedIn = $derived(accounts.live.filter((v) => v.signIn === 'signedIn'));
  let signedOut = $derived(accounts.live.length - signedIn.length);
  let shown = $derived(signedIn.slice(0, SHOWN));
  let open = $state<string | null>(null);

  $effect(() => {
    for (const v of signedIn) void sessions.usage.ensure(v.profile.id);
  });

  function expiryText(e: LoginExpiry): string {
    if (e.level === 'expired') return t('attention.expiry.expired');
    if (e.level === 'urgent') return t('attention.expiry.urgent');
    return t('attention.expiry.warning', { date: day(e.earliest ?? 0) });
  }

  function limitText(w: RateLimit): string {
    return w.status === 'rejected'
      ? t('attention.account.limitReached', { window: windowShort(w) })
      : t('attention.account.limit', { window: windowShort(w), percent: Math.round(w.usedPercent ?? 0) });
  }

  function label(view: ProfileView, w: RateLimit | null, e: LoginExpiry): string {
    const parts = [view.profile.label];
    if (w) parts.push(limitText(w));
    if (warns(e.level)) parts.push(expiryText(e));
    return parts.join(', ');
  }

  function settingsLink(): void {
    open = null;
    ui.openSettings('accounts');
  }
</script>

{#each shown as view (view.profile.id)}
  {@const expiry = loginExpiry(view, now)}
  {@const windows = sessions.usage.of(view.profile.id)}
  {@const w = headlineWindow(windows, now)}
  {@const tone = w ? windowTone(w) : 'ok'}
  <Popover.Root bind:open={() => open === view.profile.id, (v) => (open = v ? view.profile.id : null)}>
    <Popover.Trigger>
      {#snippet child({ props })}
        <StatusButton {...props} data-status-account={view.profile.id} aria-label={label(view, w, expiry)}>
          <span
            class="size-1.5 shrink-0 rounded-full"
            style:background={safeColor(view.profile.color)}
            aria-hidden="true"
          ></span>
          <span class="max-w-28 truncate">{view.profile.label}</span>
          {#if w}
            <span
              class={cn(
                'tabular-nums',
                tone === 'limit' && 'text-state-error',
                tone === 'near' && 'text-state-attention',
                tone === 'ok' && 'text-faint',
              )}
              data-limit={tone}
            >
              {limitText(w)}
            </span>
          {/if}
          {#if warns(expiry.level)}
            <span
              class={cn(
                'flex items-center gap-0.5',
                expiry.level === 'warning' ? 'text-state-attention' : 'text-state-error',
              )}
              data-expiry={expiry.level}
            >
              <KeyRound class="size-3 shrink-0" aria-hidden="true" />
              {expiryText(expiry)}
            </span>
          {/if}
        </StatusButton>
      {/snippet}
    </Popover.Trigger>
    <Popover.Content side="top" align="start" class="w-80 p-0">
      <AccountDetails {view} {windows} {now} onSettings={settingsLink} />
    </Popover.Content>
  </Popover.Root>
{/each}
{#if signedIn.length > SHOWN}
  <StatusButton onclick={() => ui.openSettings('accounts')} class="text-faint">
    {t('attention.account.more', { count: signedIn.length - SHOWN })}
  </StatusButton>
{/if}
{#if signedOut > 0}
  <StatusButton
    onclick={() => ui.openSettings('accounts')}
    class="text-faint"
    data-status-signed-out={signedOut}
    title={t('attention.account.signedOutTitle')}
  >
    <KeyRound class="size-3 shrink-0" aria-hidden="true" />
    {t('attention.account.signedOut', { count: signedOut })}
  </StatusButton>
{/if}
