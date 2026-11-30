<script lang="ts">
  // "Continue in <account>": two cards, the account the
  // chat is in now and the one it continues in (plan and e-mail where they are known), what the move
  // means for the conversation (what needs care on an amber plaque, the rest in grey lines), then the
  // user's button, which names the account. Nothing is launched or
  // sent: the chat changes its account in place and the user's next message goes on there. A refusal
  // stays here with its reason and the one thing to do about it. A chat that has said nothing moves
  // without it (`continuing.quiet`); only its refusal shows here. "From" is where the continue starts:
  // a pending move's source, which the core takes back first (the preview names it). Its card says
  // "Now" while that is the chat's account, else "From": the chip names the pending move's account.
  import { PROGRAM } from '$lib/accounts/names';
  import { Button, Dialog, fullText, IconBadge, Skeleton } from '$lib/components/ui';
  import { ArrowRight, Info, RefreshCw, TriangleAlert } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ContinueWarning, ProfileView } from '$lib/runtime/types';
  import { accounts, app, continuing, sessions, ui } from '$lib/stores';
  import AccountMark from './AccountMark.svelte';

  const t = i18n.t;
  /** A short read shows no dialog that closes at once (a chat that has said nothing moves without). */
  const PATIENCE_MS = 150;

  let asked = $derived(continuing.asked);
  let from = $derived(
    accounts.view(continuing.preview?.from ?? (asked ? continuing.sourceOf(asked.chat) : null) ?? undefined),
  );
  let to = $derived(accounts.view(asked?.target));
  /** The chat is in the account it continues from: not so after a move that waits for its answer. */
  let fromNow = $derived(
    from !== undefined && asked !== null && app.chat(asked.chat)?.session.profileId === from.profile.id,
  );
  let preview = $derived(continuing.preview);
  let block = $derived(continuing.refused);
  let working = $derived(continuing.step === 'working');
  let ready = $derived(continuing.step === 'ready' || working);

  let slow = $state(false);
  $effect(() => {
    slow = false;
    if (!asked || continuing.step !== 'loading') return;
    const timer = setTimeout(() => (slow = true), PATIENCE_MS);
    return () => clearTimeout(timer);
  });
  let open = $derived(
    asked !== null && !continuing.quiet && from !== undefined && to !== undefined && (ready || slow),
  );

  const AMBER: ReadonlySet<ContinueWarning> = new Set([
    'toPersonal',
    'intoOrganization',
    'otherOrganization',
  ]);
  /** What needs care first, on its plaque; the rest under it. */
  let lines = $derived(
    (preview?.allowed ? preview.warnings : [])
      .map((w) => ({ key: w, text: words(w), amber: AMBER.has(w) }))
      .sort((a, b) => Number(b.amber) - Number(a.amber)),
  );
  let amber = $derived(lines.some((l) => l.amber));

  /** The title of an amber plaque; its line stands under it. */
  function heading(w: ContinueWarning): string {
    switch (w) {
      case 'toPersonal':
        return t('continue.head.toPersonal');
      case 'intoOrganization':
        return t('continue.head.intoOrganization');
      default:
        return t('continue.head.otherOrganization');
    }
  }

  function words(w: ContinueWarning): string {
    switch (w) {
      case 'resent':
        return t('continue.line.resent');
      case 'toPersonal':
        return t('continue.line.toPersonal');
      case 'intoOrganization':
        return t('continue.line.intoOrganization', { account: to?.profile.label ?? '' });
      case 'otherOrganization':
        return t('continue.line.otherOrganization');
      case 'modelDropped':
        return t('continue.line.modelDropped', { model: preview?.model?.from ?? '' });
      case 'sameSignIn':
        return t('continue.line.sameSignIn');
    }
  }

  /** The refusal's sentence and its one action. */
  let why = $derived.by(() => {
    if (!block) return null;
    const account = to?.profile.label ?? '';
    const fromName = from?.profile.label ?? '';
    switch (block.code) {
      case 'sourceBusy':
        return { text: t('continue.why.sourceBusy'), action: 'close' as const };
      case 'backgroundWork':
        return { text: t('continue.why.backgroundWork'), action: 'stop' as const };
      case 'noTranscript':
      case 'ambiguousTranscript':
        return { text: t('continue.why.noTranscript'), action: 'summary' as const };
      case 'notSignedIn':
      case 'identityChanged':
      case 'signInRunning':
        return { text: t('continue.why.signIn', { account }), action: 'signIn' as const };
      case 'continueNotAllowed':
        // A removed account's switch cannot be reached any more.
        return {
          text: t('continue.why.continueNotAllowed', { account: fromName }),
          action: from?.removed ? ('close' as const) : ('switch' as const),
        };
      case 'policyVersionBlocked':
        return {
          text: t('continue.why.policyVersionBlocked', { account, program: PROGRAM }),
          action: 'close' as const,
        };
      case 'stageFailed':
        return {
          text: t('continue.why.stageFailed', { reason: block.message.replace(/\.$/u, '') }),
          action: 'again' as const,
        };
      case 'conversationOpen':
        return { text: t('continue.why.conversationOpen'), action: 'close' as const };
      case 'picturesOpen':
        return { text: t('continue.why.picturesOpen'), action: 'again' as const };
      case 'programMissing':
        return { text: t('continue.why.programMissing', { program: PROGRAM }), action: 'about' as const };
      default:
        return { text: block.message, action: 'close' as const };
    }
  });

  function close(): void {
    continuing.dismiss();
  }

  function act(): void {
    const chat = asked?.chat;
    const target = asked?.target;
    if (!chat || !target || !why) return;
    switch (why.action) {
      case 'close':
        close();
        break;
      case 'stop':
        close();
        void sessions.endBackgroundWork(chat);
        break;
      case 'summary':
        void continuing.openHandOff(chat, target);
        break;
      case 'signIn':
        close();
        void accounts.signInAgain(target);
        break;
      case 'switch':
        close();
        if (from) ui.openSettings('aiAccounts', { account: from.profile.id, row: `continue-${target}` });
        break;
      case 'about':
        close();
        ui.openSettings('about', { row: 'program-claude' });
        break;
      case 'again':
        void continuing.ask(chat, target);
        break;
    }
  }

  const ACTION = {
    close: 'continue.do.close',
    stop: 'continue.do.stop',
    summary: 'continue.summary',
    signIn: 'continue.do.signIn',
    switch: 'continue.do.openSwitch',
    about: 'continue.do.openAbout',
    again: 'continue.do.tryAgain',
  } as const;

  // The focus once the lines are there: Cancel (or the refusal's safe button)
  // when an amber line or a refusal is there, else Continue. The dialog's own first focus covers a
  // preview that was in when it opened; this covers one that came later, a refusal after a click,
  // and a read again.
  let safeButton = $state<HTMLButtonElement | null>(null);
  let yesButton = $state<HTMLButtonElement | null>(null);
  let focusOn = $derived(!open || !ready || working ? null : amber || why ? 'safe' : 'yes');
  $effect(() => {
    if (focusOn === null) return;
    (focusOn === 'safe' ? safeButton : yesButton)?.focus({ preventScroll: true });
  });
</script>

{#snippet side(view: ProfileView, which: 'from' | 'to')}
  {@const about = [view.plan?.label, view.email].filter((part) => part).join(' · ')}
  <div
    class={[
      'grid min-w-0 justify-items-center gap-0.5 rounded-md border px-3 pt-3 pb-3.5 text-center leading-snug',
      which === 'to' ? 'border-line-strong bg-selected' : 'border-line',
    ]}
    data-continue-side={which}
  >
    <span class="text-caption text-faint">
      {which === 'to' ? t('continue.to') : fromNow ? t('continue.now') : t('continue.from')}
    </span>
    <span class="mt-1 mb-1.5 flex"><AccountMark account={view} size={34} /></span>
    <span class="max-w-full truncate font-semibold" use:fullText data-continue-name>
      {view.profile.label}
    </span>
    {#if about}<span class="max-w-full truncate text-label text-muted" use:fullText>{about}</span>{/if}
  </div>
{/snippet}

<Dialog
  {open}
  title={t('continue.title', { account: to?.profile.label ?? '' })}
  size="lg"
  initialFocus={amber || block ? 'safe' : 'primary'}
  busy={working}
  onclose={close}
  data-continue-dialog={asked?.target}
>
  {#if from && to}
    <div class="grid grid-cols-[minmax(0,1fr)_28px_minmax(0,1fr)] items-center gap-2" data-continue-move>
      {@render side(from, 'from')}
      <IconBadge icon={ArrowRight} class="justify-self-center" data-continue-arrow />
      {@render side(to, 'to')}
    </div>
  {/if}
  {#if !ready}
    <Skeleton lines={2} label={t('continue.title', { account: to?.profile.label ?? '' })} />
  {:else}
    {#if lines.length > 0}
      <ul class="m-0 grid list-none gap-2.5 p-0" data-continue-lines>
        {#each lines as line (line.key)}
          {#if line.amber}
            <li
              class="flex items-start gap-[11px] rounded-md border border-line bg-attention-soft px-3.5 py-[11px]"
              data-continue-line={line.key}
            >
              <TriangleAlert size={16} class="mt-0.5 shrink-0 text-attention" />
              <span class="grid min-w-0 leading-snug">
                <span class="font-medium text-attention">{heading(line.key)}</span>
                <span class="text-label text-muted">{line.text}</span>
              </span>
            </li>
          {:else}
            <li class="flex items-start gap-[11px] px-3.5 text-muted" data-continue-line={line.key}>
              {#if line.key === 'resent'}
                <RefreshCw size={14} class="mt-[3px] shrink-0" />
              {:else}
                <Info size={14} class="mt-[3px] shrink-0" />
              {/if}
              <span class="min-w-0">{line.text}</span>
            </li>
          {/if}
        {/each}
      </ul>
    {/if}
    {#if why}
      <p class="text-error select-text" role="alert" data-continue-refused={block?.code}>{why.text}</p>
    {/if}
  {/if}
  {#snippet actions()}
    {#if why && why.action !== 'close'}
      <Button bind:ref={safeButton} variant="ghost" data-safe onclick={close}>{t('ui.cancel')}</Button>
      <Button variant="primary" onclick={act} data-continue-action={why.action}>
        {t(ACTION[why.action])}
      </Button>
    {:else if why}
      <Button bind:ref={safeButton} variant="primary" data-safe onclick={close} data-continue-action="close">
        {t('continue.do.close')}
      </Button>
    {:else}
      <Button bind:ref={safeButton} variant="ghost" data-safe disabled={working} onclick={close}>
        {t('ui.cancel')}
      </Button>
      <Button
        bind:ref={yesButton}
        variant="primary"
        hint={amber ? undefined : 'Enter'}
        busy={working}
        disabled={!ready || !preview?.allowed}
        onclick={() => void continuing.confirm()}
        class="max-w-[320px]"
        data-continue-yes
      >
        <span class="min-w-0 truncate">
          {working ? t('continue.working') : t('continue.title', { account: to?.profile.label ?? '' })}
        </span>
      </Button>
    {/if}
  {/snippet}
</Dialog>
