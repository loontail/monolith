<script lang="ts">
  // The chat's state where the conversation does not show it (chat-structured.md 5):
  // starting, working, an error with [Retry], not running, a refused send, events that could
  // not be read with [Reload] (CU-20: a read, on the click). Every button is the user's
  // click; nothing retries or resumes by itself.
  import CircleX from '@lucide/svelte/icons/circle-x';
  import DatabaseZap from '@lucide/svelte/icons/database-zap';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import MessageSquareText from '@lucide/svelte/icons/message-square-text';
  import Power from '@lucide/svelte/icons/power';
  import RotateCw from '@lucide/svelte/icons/rotate-cw';
  import { Button } from '$lib/components/ui/button/index.js';
  import RefusalCard from '$lib/components/session/RefusalCard.svelte';
  import type { TailKind } from '$lib/chat/view';
  import { formatDuration, formatTokens } from '$lib/chat/format';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app, worktrees } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';

  let {
    tail,
    session,
    onRetry,
    onResend,
    onSignIn,
    onOpenCli,
    onReload = () => {},
  }: {
    tail: TailKind;
    session: LiveSession;
    onRetry: () => void;
    onResend: () => void;
    onSignIn: () => void;
    onOpenCli: () => void;
    onReload?: () => void;
  } = $props();
  const t = i18n.t;
  // A chat whose worktree was removed is not resumed (W2-11).
  let worktreeRemoved = $derived(worktrees.isRemoved(app.chat(session.id)?.session.worktreeId));

  // The Working row counts the seconds of the running turn from its start (its user
  // message), not from when the row appeared (bugs-reported E7); display only.
  let mounted = $state(Date.now());
  let now = $state(Date.now());
  $effect(() => {
    if (tail !== 'working') return;
    mounted = Date.now();
    now = mounted;
    const timer = setInterval(() => (now = Date.now()), 1000);
    return () => clearInterval(timer);
  });
  let since = $derived(Math.min(session.timeline.turnStartedAt ?? mounted, now));
  let elapsed = $derived(now - since >= 2000 ? formatDuration(Math.floor((now - since) / 1000) * 1000) : '');
  let output = $derived(session.timeline.turnOutput);
</script>

{#if tail === 'starting'}
  <p class="flex h-8 items-center gap-2.5 text-[13px] text-muted-foreground" role="status">
    <LoaderCircle class="size-4 animate-spin" />{t('chat.starting')}
  </p>
{:else if tail === 'working'}
  <p class="flex h-8 items-center gap-2.5 text-[13px]" role="status">
    <span class="grid size-4 place-items-center">
      <span class="working-dot size-2 rounded-full bg-state-working"></span>
    </span>
    <span class="shimmer">{t('chat.working')}</span>
    {#if elapsed}<span class="text-faint tabular-nums">{elapsed}</span>{/if}
    {#if output > 0}
      <span class="text-faint tabular-nums" title={t('chat.outputTokensTitle')} data-output-tokens>
        · {t('chat.outputTokens', { tokens: formatTokens(output) })}
      </span>
    {/if}
    {#if session.retrying}
      <span class="text-faint">
        · {session.retrying.attempt !== null && session.retrying.maxRetries !== null
          ? t('chat.retrying', { attempt: session.retrying.attempt, max: session.retrying.maxRetries })
          : t('chat.retryingPlain')}
      </span>
    {/if}
  </p>
{:else if tail === 'error'}
  <div
    class="flex items-start gap-3.5 rounded-xl border border-state-error/30 bg-state-error/[0.06] px-4 py-3.5"
    role="alert"
  >
    <CircleX class="mt-0.5 size-[18px] shrink-0 text-state-error" />
    <div class="min-w-0 flex-1">
      <p class="text-[13.5px] leading-5 font-medium text-foreground">{t('chat.error.title')}</p>
      <p class="mt-0.5 text-[12.5px] leading-5 text-muted-foreground">{t('chat.error.body')}</p>
      {#if session.stateReason}
        <p
          class="mt-2 rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-[11.5px] leading-[1.55] break-words text-body select-text"
        >
          {session.stateReason}
        </p>
      {/if}
    </div>
    <Button size="sm" variant="outline" disabled={session.pending === 'retry'} onclick={onRetry}>
      {#if session.pending === 'retry'}<LoaderCircle class="animate-spin" />{:else}<RotateCw />{/if}
      {t('chat.retry')}
    </Button>
  </div>
{:else if tail === 'refusal' && session.refusal}
  <RefusalCard
    error={session.refusal}
    chat={session.id}
    busy={session.sending || session.pending !== null}
    {onSignIn}
    onRetry={onResend}
    {onOpenCli}
    onDismiss={() => (session.refusal = null)}
  />
{:else if tail === 'attachFailed'}
  <div
    class="flex items-start gap-3.5 rounded-xl border border-border bg-card px-4 py-3.5"
    role="alert"
    data-attach-failed
  >
    <DatabaseZap class="mt-0.5 size-[18px] shrink-0 text-muted-foreground" />
    <div class="min-w-0 flex-1">
      <p class="text-[13.5px] leading-5 font-medium text-foreground">{t('chat.attachFailed.title')}</p>
      <p class="mt-0.5 text-[12.5px] leading-5 text-muted-foreground">{t('chat.attachFailed.body')}</p>
      {#if session.attachError?.message}
        <p
          class="mt-2 rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-[11.5px] leading-[1.55] break-words text-body select-text"
        >
          {session.attachError.message}
        </p>
      {/if}
    </div>
    <Button size="sm" variant="outline" onclick={onReload}>
      <RotateCw />{t('chat.reload')}
    </Button>
  </div>
{:else if tail === 'exited'}
  <p class="flex h-8 items-center gap-2.5 text-[12.5px] text-faint">
    <Power class="size-3.5" />{worktreeRemoved ? `${t('worktree.chat.removed')}.` : t('chat.exited')}
  </p>
{:else if tail === 'empty'}
  <div class="flex flex-col items-center gap-2.5 pt-[18vh] text-center">
    <span
      class="grid size-10 place-items-center rounded-full border border-border bg-card text-muted-foreground"
    >
      <MessageSquareText class="size-[18px]" />
    </span>
    <p class="text-[13.5px] text-muted-foreground">{t('chat.empty')}</p>
  </div>
{/if}

<style>
  .working-dot {
    animation: pulse 1.6s var(--ease) infinite;
  }
  @keyframes pulse {
    0%,
    100% {
      opacity: 1;
      box-shadow: 0 0 0 0 color-mix(in srgb, var(--state-working) 35%, transparent);
    }
    50% {
      opacity: 0.5;
      box-shadow: 0 0 0 4px color-mix(in srgb, var(--state-working) 0%, transparent);
    }
  }
</style>
