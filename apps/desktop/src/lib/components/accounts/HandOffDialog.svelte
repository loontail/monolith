<script lang="ts">
  // "New chat with a summary": the summary the
  // core built from the chat's stored events, which the user reads and edits; the user's "Start in
  // …" starts a new chat under that account and sends the text as its first message. The source chat
  // stays as it is. Nothing is sent without the click, and a start that failed keeps the text.
  import { PROGRAM, planKind, shortName } from '$lib/accounts/names';
  import { Button, Dialog, Skeleton, Textarea } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { primaryKey } from '$lib/platform';
  import { accounts, app, continuing, ui } from '$lib/stores';

  const t = i18n.t;

  let asked = $derived(continuing.handOff);
  let from = $derived(accounts.view(app.chat(asked?.chat ?? '')?.session.profileId));
  let to = $derived(accounts.view(asked?.target));
  let open = $derived(asked !== null && to !== undefined);
  let loading = $derived(continuing.draftStep === 'loading');
  let working = $derived(continuing.draftStep === 'working');
  let block = $derived(continuing.handOffBlock);
  let empty = $derived(continuing.draft.trim() === '');

  /** The amber line of the plans (an unknown plan counts as an organization's here). */
  let planLine = $derived.by(() => {
    if (!from || !to) return null;
    const fromOrg = planKind(from) !== 'personal';
    const toOrg = planKind(to) !== 'personal';
    if (fromOrg && !toOrg) return t('continue.line.toPersonal');
    if (toOrg && !fromOrg) return t('continue.line.intoOrganization', { account: to.profile.label });
    return null;
  });

  let why = $derived.by(() => {
    if (!block) return null;
    const account = to?.profile.label ?? '';
    switch (block.code) {
      case 'continueNotAllowed':
        // A removed account's switch cannot be reached any more.
        return {
          text: t('continue.why.continueNotAllowed', { account: from?.profile.label ?? '' }),
          action: from?.removed ? ('close' as const) : ('switch' as const),
        };
      case 'notSignedIn':
      case 'identityChanged':
      case 'signInRunning':
        return { text: t('continue.why.signIn', { account }), action: 'signIn' as const };
      case 'programMissing':
        return { text: t('continue.why.programMissing', { program: PROGRAM }), action: 'about' as const };
      case 'trustRequired':
        return { text: t('continue.why.trustRequired'), action: 'review' as const };
      default:
        return { text: block.message, action: 'close' as const };
    }
  });

  const ACTION = {
    switch: 'continue.do.openSwitch',
    signIn: 'continue.do.signIn',
    about: 'continue.do.openAbout',
    review: 'continue.do.review',
    close: 'continue.do.close',
  } as const;

  function close(): void {
    continuing.closeHandOff();
  }

  function act(): void {
    const target = asked?.target;
    const chat = asked ? app.chat(asked.chat) : undefined;
    if (!why || !target) return;
    close();
    switch (why.action) {
      case 'switch':
        if (from) ui.openSettings('aiAccounts', { account: from.profile.id, row: `continue-${target}` });
        break;
      case 'signIn':
        void accounts.signInAgain(target);
        break;
      case 'about':
        ui.openSettings('about', { row: 'program-claude' });
        break;
      case 'review':
        if (chat) ui.openSettings('projects', { project: chat.session.projectId });
        break;
      case 'close':
        break;
    }
  }

  function start(): void {
    if (!empty && !working && !loading && !block) void continuing.startHandOff();
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && primaryKey(event) && !event.altKey && !event.shiftKey) {
      event.preventDefault();
      start();
    }
  }

  // The focus is in the text, at its end, once it is there; on Cancel once a refusal stands in its
  // place (the buttons it had are gone then).
  let field = $state<HTMLTextAreaElement | null>(null);
  $effect(() => {
    if (!field || loading) return;
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  });
  let safeButton = $state<HTMLButtonElement | null>(null);
  let refusal = $derived(open && !loading ? (block?.code ?? null) : null);
  $effect(() => {
    if (refusal !== null) safeButton?.focus({ preventScroll: true });
  });
</script>

<Dialog
  {open}
  title={t('continue.handOff.title')}
  size="lg"
  initialFocus={block ? 'safe' : 'first'}
  busy={working}
  onclose={close}
  data-handoff-dialog={asked?.target}
>
  {#if loading}
    <Skeleton lines={3} label={t('continue.handOff.label')} />
  {:else if why}
    <p class="text-error select-text" role="alert" data-handoff-refused={block?.code}>{why.text}</p>
  {:else}
    <Textarea
      bind:ref={field}
      value={continuing.draft}
      oninput={(e) => continuing.editDraft(e.currentTarget.value)}
      {onkeydown}
      minHeight={84}
      maxHeight={320}
      disabled={working}
      aria-label={t('continue.handOff.label')}
      data-handoff-text
    />
    <div class="grid gap-1 text-label">
      {#if continuing.draftError}
        <p class="text-error select-text" role="alert" data-handoff-failed>
          {t('continue.handOff.failed', { reason: continuing.draftError })}
        </p>
      {/if}
      {#if continuing.draftWorking}
        <p class="text-muted" data-handoff-working>{t('continue.handOff.working')}</p>
      {/if}
      {#if planLine}
        <p class="text-attention" data-handoff-plan>{planLine}</p>
      {/if}
      {#if continuing.startError}
        <p class="text-error select-text" role="alert" data-handoff-start-failed>
          {continuing.startError.message}
        </p>
      {/if}
    </div>
  {/if}
  {#snippet actions()}
    {#if why}
      <Button bind:ref={safeButton} variant="ghost" data-safe onclick={close}>{t('ui.cancel')}</Button>
      {#if why.action !== 'close'}
        <Button variant="primary" onclick={act} data-handoff-action={why.action}>
          {t(ACTION[why.action])}
        </Button>
      {/if}
    {:else}
      <Button variant="ghost" data-safe disabled={working} onclick={close}>{t('ui.cancel')}</Button>
      <Button
        variant="primary"
        hint="Ctrl Enter"
        busy={working}
        why={empty && !loading ? t('continue.handOff.empty') : undefined}
        disabled={loading}
        onclick={start}
        data-handoff-start
      >
        {t('continue.handOff.start', { account: to ? shortName(to, accounts.live) : '' })}
      </Button>
    {/if}
  {/snippet}
</Dialog>
