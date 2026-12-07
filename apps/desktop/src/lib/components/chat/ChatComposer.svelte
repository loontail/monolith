<script lang="ts">
  // A chat's composer, one card as New chat's is: the text, and inside the card at its foot Attach,
  // Stop and Send; under the card the plates (how the model answers: the model, its effort and
  // Ultracode; the permission mode) and the context figure. While a turn runs Send queues and Stop
  // stands before it; Stop also stops the chat's agents when no turn runs. A Stop that
  // nothing ends after 8 s becomes "Stop now", which ends the process. Picks apply live where the CLI
  // takes them, else with the next message (a dot on the plate, and its tooltip, say so). Every send
  // and stop is the user's click or key.
  import { untrack } from 'svelte';
  import { bypassBlock, bypassRow, shownMode } from '$lib/bypass/model';
  import { chatMentions } from '$lib/chat/mentionSource';
  import { findModel, modelLabel } from '$lib/chat/models';
  import { ConfirmDialog, IconButton } from '$lib/components/ui';
  import { ArrowUp, Stop } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app, chatActions, keymap, policy, sessions } from '$lib/stores';
  import { chipView, effortMarks } from '$lib/stores/options.svelte';
  import { chatCommands, stopTarget, type LiveSession } from '$lib/stores/sessions.svelte';
  import { BYPASS_MODE, type EffortSettings } from '$lib/runtime/types';
  import BypassConfirm from '../bypass/BypassConfirm.svelte';
  import ModelMenu from '../composer/ModelMenu.svelte';
  import PermissionMenu from '../composer/PermissionMenu.svelte';
  import PromptBox from '../composer/PromptBox.svelte';
  import ContextMeter from './dock/ContextMeter.svelte';

  let { session, autofocus = true }: { session: LiveSession; autofocus?: boolean } = $props();
  const t = i18n.t;

  /** After this long without an end, Stop ends the process. */
  const STOP_NOW_MS = 8000;

  const takesFocus = untrack(() => autofocus);
  let chat = $derived(app.chat(session.id));
  let profileId = $derived(chat?.session.profileId ?? null);
  let projectId = $derived(chat?.session.projectId ?? null);

  // ---- Send and Stop ----

  let target = $derived(stopTarget(session));
  let stoppable = $derived(target !== null);
  let press = $derived(session.parts.view.stopAt);
  /** Stop was taken of what it would stop now, and that still runs. */
  let pressed = $derived(press !== null && press.what === target);
  // What it stopped ended: the next Stop is a new one (the agents' after the turn's).
  $effect(() => {
    if (press !== null && !pressed) session.parts.view.stopAt = null;
  });
  let late = $state(false);
  $effect(() => {
    late = false;
    if (press === null || !pressed) return;
    const timer = setTimeout(() => (late = true), Math.max(0, press.at + STOP_NOW_MS - Date.now()));
    return () => clearTimeout(timer);
  });

  let hasDraft = $derived(session.draft.trim() !== '' || session.attachments.length > 0);
  let why = $derived(
    !sessions.available
      ? t('composer.why.runtime')
      : sessions.trust !== null
        ? t('composer.why.trust')
        : null,
  );
  let canSend = $derived(why === null && hasDraft && !session.sending);

  function send(): void {
    if (canSend) void sessions.send(session.id);
  }

  function stop(): void {
    if (pressed && late) void sessions.stopNow(session.id);
    else if (!pressed) void sessions.stopWork(session.id);
  }

  // Stop goes when what it stopped ended: the keys it had go to the box, not to the page. The blur
  // the webview fires while it takes Stop away (Stop is no longer stoppable then) keeps the mark.
  let stopFocused = false;
  $effect(() => {
    if (stoppable || !stopFocused) return;
    stopFocused = false;
    const at = document.activeElement;
    if (at === null || at === document.body) session.parts.view.focusBox(session.draft.length);
  });

  // ---- The plates ----

  let view = $derived(chipView(session));
  let catalog = $derived(sessions.catalog(session, profileId));
  let catalogState = $derived(profileId ? sessions.options.catalogState(profileId) : null);
  // A chat whose CLI has not reported its catalog in this run shows its account's last one (a read).
  $effect(() => {
    if (profileId && session.models.length === 0 && !sessions.profileModels.has(profileId))
      void sessions.loadProfileModels(profileId);
  });
  $effect(() => {
    void policy.ensure(profileId, projectId);
  });
  let autoPolicy = $derived(policy.autoOff(profileId, projectId));
  let bypass = $derived(
    bypassRow(
      bypassBlock({ removed: false, views: [policy.view(profileId, projectId), policy.view(profileId)] }),
      session.parts.bypass.optIn,
    ),
  );
  // A pick of Bypass whose restart waits (the process has no flag yet: it restarts once its work is
  // done) shows at once, with the plate's dot for when it applies.
  let waits = $derived(session.parts.bypass.restartPending && session.options.permissionMode === BYPASS_MODE);
  let mode = $derived(shownMode(waits ? BYPASS_MODE : view.mode, bypass, autoPolicy));
  /** The mode plate: Bypass's question hangs from it. */
  let modePlate = $state<HTMLButtonElement | null>(null);
  let info = $derived(findModel(catalog, view.model, session.init?.model ?? null));
  let later = $derived(session.parts.options.nextStart);
  /**
   * A pick or another action of the chat is on its way: the plates wait, and keep the focus the
   * pick gave back to them (a disabled plate would drop it to the page).
   */
  let waiting = $derived(session.pending !== null || view.pending !== null);
  /**
   * The effort and Ultracode go to the CLI together, from the one plate: what the pick changed gives
   * it the spinner and the dot, and Ultracode's row its spinner.
   */
  let marks = $derived(effortMarks(session.parts.options));

  function pickEffort(settings: EffortSettings): void {
    void sessions.applySettings(session.id, settings);
  }
  let fableAsk = $derived(session.parts.options.fableAsk);

  // ---- The lists ----

  let mentions = $derived(chatMentions(session.id));
  let commands = $derived({
    ...chatCommands(session),
    loading: session.state === 'starting' && (session.init?.commands.length ?? 0) === 0,
  });
  let queued = $derived(session.timeline.queued.findLast((item) => item.itemId !== null && !item.pending));
</script>

<PromptBox
  value={session.draft}
  files={session.attachments}
  placeholder={session.working ? t('composer.placeholder.queue') : t('composer.placeholder')}
  label={t('composer.label')}
  disabled={!sessions.available}
  autofocus={takesFocus}
  focus={session.parts.view.focus}
  onFocused={() => (session.parts.view.focus = null)}
  {commands}
  {mentions}
  queued={queued !== undefined && session.running}
  onInput={(text) => sessions.editDraft(session.id, text)}
  onAttach={(added) => sessions.addAttachments(session.id, added)}
  onRemoveFile={(id) => sessions.removeAttachment(session.id, id)}
  onProblem={(text) => (session.parts.view.problem = { text })}
  onSend={send}
  onEditQueued={() => queued && void chatActions.editQueued(session.id, queued)}
>
  {#snippet chips()}
    <ModelMenu
      {catalog}
      model={view.model}
      reported={session.init?.model ?? null}
      running={view.runningModel}
      pending={view.pending === 'model' || marks.level.pending || marks.ultracode.pending}
      {waiting}
      later={'model' in later || marks.level.later || marks.ultracode.later}
      loading={catalogState === 'loading'}
      failed={catalogState && catalogState !== 'loading' ? catalogState.message : null}
      disabled={!sessions.available}
      effort={view.effort}
      ultracode={view.ultracode}
      effective={session.effective}
      tools={session.init ? session.init.tools : null}
      ultracodePending={marks.ultracode.pending}
      onpick={(model) => sessions.options.pickModel(session.id, model, catalog)}
      onpickEffort={(effort) => pickEffort({ effort, ultracode: view.ultracode })}
      onpickUltracode={(ultracode) => pickEffort({ effort: view.effort, ultracode })}
      onretry={() => profileId && void sessions.checkProfileModels(profileId)}
      onload={() => profileId && void sessions.checkProfileModels(profileId)}
    />
    <PermissionMenu
      bind:plate={modePlate}
      {mode}
      model={info}
      {autoPolicy}
      {bypass}
      pending={view.pending === 'mode'}
      later={'mode' in later || session.parts.bypass.restartPending}
      afterTurn={session.working || waits}
      {waiting}
      disabled={!sessions.available}
      onpick={(m) => void sessions.setPermissionMode(session.id, m)}
      onbypass={() => sessions.bypass.ask(session.id)}
      onbypassOff={() => void sessions.bypass.turnOff(session.id)}
    />
  {/snippet}
  {#snippet aside()}
    <ContextMeter {session} />
  {/snippet}
  {#snippet end()}
    {#if stoppable}
      {@const now = pressed && late}
      <IconButton
        variant="outline"
        size="lg"
        corner="nested"
        icon={Stop}
        iconSize={14}
        label={now ? t('composer.stopNow') : t('composer.stop')}
        keys={now ? undefined : keymap.caps('chat.stop')}
        tip="top"
        busy={pressed && !late}
        data-stop
        data-measure="stop"
        onclick={stop}
        onfocus={() => (stopFocused = true)}
        onblur={() => {
          if (stoppable) stopFocused = false;
        }}
      />
    {/if}
    <IconButton
      variant="primary"
      size="lg"
      corner="nested"
      icon={ArrowUp}
      label={session.working ? t('composer.queue') : t('composer.send')}
      tip="top"
      why={why ?? undefined}
      disabled={!hasDraft && why === null}
      busy={session.sending}
      data-send
      data-measure="send"
      onclick={send}
    />
  {/snippet}
</PromptBox>

<ConfirmDialog
  open={fableAsk !== null}
  title={t('model.credits.title', {
    model: (fableAsk && modelLabel(catalog, fableAsk.model, null)) ?? t('model.default'),
  })}
  text={t('model.credits.text')}
  confirm={{ label: t('model.credits.use') }}
  onconfirm={() => void sessions.options.confirmFable(session.id)}
  oncancel={() => sessions.options.cancelFable(session.id)}
/>
<BypassConfirm sessionId={session.id} anchor={modePlate} />
