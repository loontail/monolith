<script lang="ts">
  // The chat's composer: the prompt box with the model, mode and effort chips. Enter sends
  // (while a turn runs the CLI queues it); Stop and Esc interrupt. A chat that is not
  // running resumes when the user sends (the runtime does that, on this send). Model, mode,
  // effort and Ultracode apply live where the CLI takes them, else from the next start.
  // Further chips come from the composer chip slot (../composer/slots.ts). Auto is off where
  // policy says so (docs/design/policy.md); such a chat runs in Manual. A chat whose
  // worktree was removed can only be read: it offers no resume (W2-11). Bypass (W3-03,
  // W3-03b) is offered in any folder where policy allows it, behind its dialog.
  //
  // W2-07a: the chips show what the running CLI reports, a pick on its way has a spinner, a
  // pick for the next start says so under the box; the first Fable pick asks once (L18);
  // a runtime warning that needs Stop shows a banner above the box (BT-05).
  import { untrack } from 'svelte';
  import { bypassBlock, bypassRow, shownMode } from '$lib/bypass/model';
  import { EFFORT_LABEL, modeName } from '$lib/chat/composer';
  import { chatMentions } from '$lib/chat/mentionSource';
  import { modelLabel } from '$lib/chat/models';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app, policy, sessions, worktrees } from '$lib/stores';
  import { chipView, type NextStart } from '$lib/stores/options.svelte';
  import BypassDialog from '../bypass/BypassDialog.svelte';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import FableConfirm from '../composer/FableConfirm.svelte';
  import OptionChips from '../composer/OptionChips.svelte';
  import PromptBox from '../composer/PromptBox.svelte';
  import WarningBanner from '../composer/WarningBanner.svelte';
  import { CHAT_COMPOSER_CHIPS, type ChatChipProps } from '../composer/slots';
  import type { Slot } from '$lib/slots';

  let {
    session,
    compact = false,
    chips: extraChips = CHAT_COMPOSER_CHIPS,
  }: { session: LiveSession; compact?: boolean; chips?: Slot<ChatChipProps> } = $props();
  const t = i18n.t;

  // A chat that opens for one of its cards (Ctrl+J, the Inbox, a notification) leaves the focus to
  // the card: it can be read and answered from the keyboard.
  const forCard = untrack(() => session.openCards.some((c) => c.request.id === sessions.focusRequest));

  let removed = $derived(!session.running && worktrees.isRemoved(app.chat(session.id)?.session.worktreeId));
  let canSend = $derived(
    sessions.available && !removed && (session.draft.trim() !== '' || session.attachments.length > 0),
  );
  let placeholder = $derived(
    removed
      ? t('worktree.chat.removed')
      : session.running && session.state === 'needsYou'
        ? t('composer.placeholderNeedsYou')
        : session.working
          ? t('composer.placeholderWorking')
          : session.running
            ? t('composer.placeholder')
            : t('composer.placeholderResume'),
  );
  let profileId = $derived(app.chat(session.id)?.session.profileId ?? null);
  // W3-06b: the `@` picker asks this chat's CLI while it runs, else lists its folder.
  let mentions = $derived(chatMentions(session.id));
  let projectId = $derived(app.chat(session.id)?.session.projectId ?? null);
  $effect(() => {
    void policy.ensure(profileId, projectId);
  });
  let autoPolicy = $derived(policy.autoOff(profileId, projectId));
  // What runs now while the process runs, else what the next start uses (bugs-reported E6:
  // a reported mode shows as reported); Auto under policy runs as Manual, and so does Bypass
  // where the chat cannot use it (W3-03).
  let view = $derived(chipView(session));
  let bypass = $derived(
    bypassRow(
      bypassBlock({
        removed: worktrees.isRemoved(app.chat(session.id)?.session.worktreeId),
        views: [policy.view(profileId, projectId), policy.view(profileId)],
      }),
      session.parts.bypass.optIn,
    ),
  );
  let mode = $derived(shownMode(view.mode, bypass, autoPolicy));
  let catalog = $derived(sessions.catalog(session, profileId));
  // A chat whose CLI has not reported its catalog in this run (not running since the app
  // started) shows its account's last one (a read).
  $effect(() => {
    if (profileId && session.models.length === 0 && !sessions.profileModels.has(profileId))
      void sessions.loadProfileModels(profileId);
  });
  let busy = $derived(
    session.pending === 'model' || session.pending === 'mode' || session.pending === 'effort',
  );
  let part = $derived(session.parts.options);
  let banner = $derived(session.parts.alerts.banner);
  let note = $derived(nextStartNote(part.nextStart));

  function nextStartNote(next: NextStart): string | null {
    const changes: string[] = [];
    if ('model' in next) changes.push(modelLabel(catalog, next.model ?? null, null) ?? t('model.default'));
    if (next.mode) changes.push(modeName(next.mode, t));
    if (next.effort) {
      const level = next.effort.effort ? t(EFFORT_LABEL[next.effort.effort]) : t('effort.default');
      changes.push(
        `${t('effort.label')} ${level}${next.effort.ultracode ? ` · ${t('effort.ultracode')}` : ''}`,
      );
    }
    return changes.length > 0 ? t('composer.nextStart', { changes: changes.join(' · ') }) : null;
  }
</script>

{#if banner}
  <WarningBanner
    code={banner}
    running={session.running}
    stopping={session.pending === 'stop'}
    onStop={() => void sessions.stop(session.id)}
  />
{/if}
{#if part.fableAsk}
  <FableConfirm
    model={modelLabel(catalog, part.fableAsk.model, null) ?? 'Fable'}
    onConfirm={() => void sessions.options.confirmFable(session.id)}
    onCancel={() => sessions.options.cancelFable(session.id)}
  />
{/if}
<PromptBox
  value={session.draft}
  attachments={session.attachments}
  commands={session.init?.commands ?? []}
  {mentions}
  hiddenCommands={session.parts.extensions.loaded?.terminalCommands ?? []}
  skills={session.parts.extensions.loaded?.skills ?? []}
  {placeholder}
  label={t('composer.label')}
  disabled={!sessions.available || removed}
  working={session.working}
  {canSend}
  busy={session.sending}
  stopping={session.pending === 'interrupt'}
  autofocus={!forCard}
  onInput={(text) => sessions.editDraft(session.id, text)}
  onAttach={(added) => sessions.addAttachments(session.id, added)}
  onRemove={(id) => sessions.removeAttachment(session.id, id)}
  onSend={() => void sessions.send(session.id)}
  onStop={() => void sessions.interrupt(session.id)}
>
  {#snippet chips()}
    <OptionChips
      model={view.model}
      reportedModel={session.init?.model ?? null}
      runningModel={view.runningModel}
      {catalog}
      {mode}
      effort={view.effort}
      ultracode={view.ultracode}
      ultracodeOff={view.ultracodeOff}
      effective={session.effective}
      tools={session.init ? session.init.tools : null}
      disabled={!sessions.available || busy || removed}
      pending={view.pending}
      {compact}
      {autoPolicy}
      {bypass}
      bypassOptIn={bypass.kind === 'on'}
      bypassPending={session.parts.bypass.restartPending}
      onModel={(m) => sessions.options.pickModel(session.id, m, catalog)}
      onMode={(m) => void sessions.setPermissionMode(session.id, m)}
      onEffort={(settings) => void sessions.applySettings(session.id, settings)}
      onBypassSetup={() => sessions.bypass.ask(session.id)}
      onBypassOff={() => void sessions.bypass.turnOff(session.id)}
    />
    {#each extraChips as chip (chip.id)}
      <chip.component {session} {compact} />
    {/each}
  {/snippet}
</PromptBox>
{#if note}
  <p class="mt-1.5 px-4 text-caption leading-4 text-muted" role="status" data-next-start>
    {note}
  </p>
{/if}

<BypassDialog sessionId={session.id} />
