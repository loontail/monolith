<script lang="ts">
  // The status bar's account popover (W3-11): the account's own sign-in, with the expiry as a
  // range (B2 CLN-13: from `loginExpiresAt` minus 3 days to `loginExpiresAt`, "sign in again
  // by" the earlier date), and its own plan windows as its chats reported them (W3-05's
  // `profile.limits.<id>`). Only this account: it names no other and offers no account
  // action (C5); the one link opens Settings › Accounts, where signing in again lives.
  import { planLabel } from '$lib/accounts/model';
  import { loginExpiry, windowTone, type ExpiryLevel } from '$lib/attention/model';
  import type { RateLimit } from '$lib/chat/events';
  import { formatWhen, isPast, sortWindows, windowLabel } from '$lib/chat/usage';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { ProfileView } from '$lib/runtime/types';
  import { cn } from '$lib/utils';

  let {
    view,
    windows,
    now,
    onSettings,
  }: {
    view: ProfileView;
    windows: readonly RateLimit[] | null;
    now: number;
    onSettings: () => void;
  } = $props();
  const t = i18n.t;
  const day = (ts: number) => new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

  let expiry = $derived(loginExpiry(view, now));
  let plan = $derived(planLabel(view.account.plan));
  let rows = $derived(sortWindows(windows ?? []));
  let reported = $derived(rows.length > 0 ? Math.max(...rows.map((r) => r.at)) : null);
  const RANGE: Readonly<Record<Exclude<ExpiryLevel, 'unknown'>, MessageKey>> = {
    ok: 'attention.expiry.rangeOk',
    warning: 'attention.expiry.range',
    urgent: 'attention.expiry.rangeUrgent',
    expired: 'attention.expiry.rangeExpired',
  };
</script>

<div class="flex flex-col gap-3 p-3.5" data-account-details={view.profile.id}>
  <div class="min-w-0">
    <p class="truncate text-[13px] font-semibold text-foreground">
      {view.profile.label}{#if plan}<span class="ml-1.5 font-normal text-muted-foreground">{plan}</span>{/if}
    </p>
    {#if expiry.level === 'unknown'}
      <p class="mt-1 text-[12.5px] leading-5 text-muted-foreground">{t('attention.expiry.unknown')}</p>
    {:else}
      <p
        class={cn(
          'mt-1 text-[12.5px] leading-5',
          expiry.level === 'ok' && 'text-muted-foreground',
          expiry.level === 'warning' && 'text-state-attention',
          (expiry.level === 'urgent' || expiry.level === 'expired') && 'text-state-error',
        )}
        data-expiry={expiry.level}
      >
        {t(RANGE[expiry.level], { earliest: day(expiry.earliest ?? 0), latest: day(expiry.latest ?? 0) })}
      </p>
      {#if expiry.level !== 'ok'}
        <p class="mt-0.5 text-[12.5px] leading-5 text-muted-foreground">{t('attention.expiry.advice')}</p>
      {/if}
    {/if}
  </div>

  <div>
    <p class="eyebrow text-faint">{t('attention.account.limitsTitle')}</p>
    {#if rows.length === 0}
      <p class="mt-1 text-[12.5px] leading-5 text-muted-foreground">{t('attention.account.noLimits')}</p>
    {:else}
      <ul class="mt-1.5 flex flex-col gap-1.5">
        {#each rows as w (w.window + ':' + (w.label ?? ''))}
          {@const past = isPast(w, now)}
          {@const tone = windowTone(w)}
          <li class={cn('flex items-baseline justify-between gap-3 text-[12.5px]', past && 'opacity-50')}>
            <span class="min-w-0 truncate text-foreground">{windowLabel(w, t)}</span>
            <span
              class={cn(
                'shrink-0 tabular-nums',
                tone === 'limit'
                  ? 'text-state-error'
                  : tone === 'near'
                    ? 'text-state-attention'
                    : 'text-muted-foreground',
              )}
            >
              {w.status === 'rejected'
                ? t('attention.account.windowReached')
                : w.usedPercent !== null
                  ? t('attention.account.windowLine', { percent: Math.round(w.usedPercent) })
                  : t('attention.account.windowNoFigure')}
              {#if past}
                · {t('attention.account.stale')}
              {:else if w.resetsAt !== null}
                · {t('attention.account.resets', { time: formatWhen(w.resetsAt, now) })}
              {/if}
            </span>
          </li>
        {/each}
      </ul>
      <p class="mt-1.5 text-[11.5px] text-faint">
        {t('attention.account.note')}
        {#if reported !== null}
          <span class="ml-0.5">{t('attention.account.asOf', { time: formatWhen(reported, now) })}</span>
        {/if}
      </p>
    {/if}
  </div>

  <button
    type="button"
    class="self-start text-[12.5px] text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
    onclick={onSettings}
  >
    {t('attention.accounts.open')}
  </button>
</div>
