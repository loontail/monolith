<script lang="ts">
  // "Continue in <account>" (docs/design/redesign/accounts-settings.md 2.11): from which account to
  // which, what the move means for the conversation, then the user's Continue. Nothing is launched or
  // sent: the chat changes its account in place and the user's next message goes on there. A refusal
  // stays here with its reason and the one thing to do about it. A chat that has said nothing moves
  // without it (`continuing.quiet`); only its refusal shows here. "From" is where the continue starts:
  // a pending move's source, which the core takes back first (the preview names it).
  import { PROGRAM } from '$lib/accounts/names';
  import { Button, Dialog, Skeleton } from '$lib/components/ui';
  import { ArrowRight } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ContinueWarning, ProfileView } from '$lib/runtime/types';
  import { accounts, continuing, sessions, ui } from '$lib/stores';
  import AccountMark from './AccountMark.svelte';

  const t = i18n.t;
  /** A short read shows no dialog that closes at once (a chat that has said nothing moves without). */
  const PATIENCE_MS = 150;

  let asked = $derived(continuing.asked);
  let from = $derived(
    accounts.view(continuing.preview?.from ?? (asked ? continuing.sourceOf(asked.chat) : null) ?? undefined),
  );
  let to = $derived(accounts.view(asked?.target));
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
  let lines = $derived(
    (preview?.allowed ? preview.warnings : []).map((w) => ({ key: w, text: words(w), amber: AMBER.has(w) })),
  );
  let amber = $derived(lines.some((l) => l.amber));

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

  /** The refusal's sentence and its one action (6.6.6). */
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

  // The focus where 2.11 puts it once the lines are there: Cancel (or the refusal's safe button)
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

<!-- `words`: the source keeps its own width up to 45 %, so a long target is cut first. -->
{#snippet side(view: ProfileView, words: string)}
  <AccountMark account={view} size={34} />
  <span class={['grid', words]}>
    <span class="truncate">{view.profile.label}</span>
    {#if view.plan}<span class="truncate text-muted">{view.plan.label}</span>{/if}
  </span>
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
    <div
      class="flex items-center gap-[13px] rounded-md border border-line px-4 py-[13px] leading-snug"
      data-continue-move
    >
      {@render side(from, 'max-w-[45%] min-w-0 shrink-0')}
      <ArrowRight size={20} class="mx-2.5 shrink-0 text-muted" />
      {@render side(to, 'min-w-0')}
    </div>
  {/if}
  {#if !ready}
    <Skeleton lines={2} label={t('continue.title', { account: to?.profile.label ?? '' })} />
  {:else}
    {#if lines.length > 0}
      <ul class="m-0 grid list-disc gap-[5px] pl-[18px]" data-continue-lines>
        {#each lines as line (line.key)}
          <li class={line.amber ? 'text-attention' : undefined} data-continue-line={line.key}>{line.text}</li>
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
        busy={working}
        disabled={!ready || !preview?.allowed}
        onclick={() => void continuing.confirm()}
        data-continue-yes
      >
        {working ? t('continue.working') : t('continue.continue')}
      </Button>
    {/if}
  {/snippet}
</Dialog>
