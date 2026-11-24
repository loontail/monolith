<script lang="ts">
  // The chat's composer: the prompt box with the model, mode and effort chips. Enter sends
  // (while a turn runs the CLI queues it); Stop and Esc interrupt. A chat that is not
  // running resumes when the user sends (the runtime does that, on this send). Model, mode,
  // effort and Ultracode apply live where the CLI takes them, else from the next start.
  // Further chips come from the composer chip slot (../composer/slots.ts). Auto is off where
  // policy says so (docs/design/policy.md); such a chat runs in Manual.
  import { i18n } from '$lib/i18n/index.svelte';
  import { app, policy, sessions } from '$lib/stores';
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

  let canSend = $derived(
    sessions.available && (session.draft.trim() !== '' || session.attachments.length > 0),
  );
  let placeholder = $derived(
    session.running && session.state === 'needsYou'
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
  let chosen = $derived(session.options.permissionMode ?? session.init?.permissionMode ?? 'default');
  let mode = $derived(autoPolicy && chosen === 'auto' ? 'default' : chosen);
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
  disabled={!sessions.available}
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
      disabled={!sessions.available || busy}
      {compact}
      {autoPolicy}
      onModel={(m) => void sessions.setModel(session.id, m)}
      onMode={(m) => void sessions.setPermissionMode(session.id, m)}
      onEffort={(settings) => void sessions.applySettings(session.id, settings)}
    />
    {#each extraChips as chip (chip.id)}
      <chip.component {session} {compact} />
    {/each}
  {/snippet}
</PromptBox>
