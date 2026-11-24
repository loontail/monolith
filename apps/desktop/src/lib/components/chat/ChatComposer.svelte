<script lang="ts">
  // The chat's composer: the prompt box with the model, mode and effort chips. Enter sends
  // (while a turn runs the CLI queues it); Stop and Esc interrupt. A chat that is not
  // running resumes when the user sends (the runtime does that, on this send). Model, mode,
  // effort and Ultracode apply live where the CLI takes them, else from the next start.
  // Further chips come from the composer chip slot (../composer/slots.ts). Auto is off where
  // policy says so (docs/design/policy.md); such a chat runs in Manual. A chat whose
  // worktree was removed can only be read: it offers no resume (W2-11). Bypass (W3-03) is
  // offered only in a Dardanus worktree chat where policy allows it, behind its dialog.
  import { bypassBlock, bypassRow, chosenMode, shownMode } from '$lib/bypass/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app, policy, sessions, worktrees } from '$lib/stores';
  import BypassDialog from '../bypass/BypassDialog.svelte';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import OptionChips from '../composer/OptionChips.svelte';
  import PromptBox from '../composer/PromptBox.svelte';
  import { CHAT_COMPOSER_CHIPS, type ChatChipProps } from '../composer/slots';
  import type { Slot } from '$lib/slots';

  let {
    session,
    compact = false,
    chips: extraChips = CHAT_COMPOSER_CHIPS,
  }: { session: LiveSession; compact?: boolean; chips?: Slot<ChatChipProps> } = $props();
  const t = i18n.t;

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
  let projectId = $derived(app.chat(session.id)?.session.projectId ?? null);
  $effect(() => {
    void policy.ensure(profileId, projectId);
  });
  let autoPolicy = $derived(policy.autoOff(profileId, projectId));
  // The chosen mode, else the one the CLI reports (shown as reported, bugs-reported E6);
  // Auto under policy runs as Manual (the runtime launches it so).
  let chosen = $derived(chosenMode(session.options.permissionMode, session.init?.permissionMode));
  let worktreeId = $derived(app.chat(session.id)?.session.worktreeId ?? null);
  let bypass = $derived(
    bypassRow(
      bypassBlock({
        worktreeId,
        removed: worktrees.isRemoved(worktreeId),
        views: [policy.view(profileId, projectId), policy.view(profileId)],
      }),
      session.parts.bypass.optIn,
    ),
  );
  let mode = $derived(shownMode(chosen, bypass, autoPolicy));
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
</script>

<PromptBox
  value={session.draft}
  attachments={session.attachments}
  commands={session.init?.commands ?? []}
  {placeholder}
  label={t('composer.label')}
  disabled={!sessions.available || removed}
  working={session.working}
  {canSend}
  busy={session.sending}
  stopping={session.pending === 'interrupt'}
  autofocus
  onInput={(text) => sessions.editDraft(session.id, text)}
  onAttach={(added) => sessions.addAttachments(session.id, added)}
  onRemove={(id) => sessions.removeAttachment(session.id, id)}
  onSend={() => void sessions.send(session.id)}
  onStop={() => void sessions.interrupt(session.id)}
>
  {#snippet chips()}
    <OptionChips
      model={session.options.model}
      reportedModel={session.init?.model ?? null}
      {catalog}
      {mode}
      effort={session.options.effort ?? session.init?.effort ?? null}
      ultracode={session.options.ultracode === true}
      effective={session.effective}
      tools={session.init ? session.init.tools : null}
      disabled={!sessions.available || busy || removed}
      {compact}
      {autoPolicy}
      {bypass}
      bypassOptIn={bypass.kind === 'on'}
      bypassPending={session.parts.bypass.restartPending}
      onModel={(m) => void sessions.setModel(session.id, m)}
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

<BypassDialog sessionId={session.id} />
