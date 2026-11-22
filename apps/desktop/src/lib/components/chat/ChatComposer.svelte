<script lang="ts">
  // The chat's composer: the prompt box with the model, mode and effort chips. Enter sends
  // (while a turn runs the CLI queues it); Stop and Esc interrupt. A chat that is not
  // running resumes when the user sends (the runtime does that, on this send).
  import { modeOf } from '$lib/chat/composer';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import OptionChips from '../composer/OptionChips.svelte';
  import PromptBox from '../composer/PromptBox.svelte';

  let { session, compact = false }: { session: LiveSession; compact?: boolean } = $props();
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
  let mode = $derived(modeOf(session.options.permissionMode ?? session.init?.permissionMode));
</script>

<PromptBox
  value={session.draft}
  attachments={session.attachments}
  commands={session.init?.slashCommands ?? []}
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
      {mode}
      effort={session.options.effort}
      effortLater={session.running}
      disabled={!sessions.available || session.pending === 'model' || session.pending === 'mode'}
      {compact}
      onModel={(m) => void sessions.setModel(session.id, m)}
      onMode={(m) => void sessions.setPermissionMode(session.id, m)}
      onEffort={(e) => sessions.setEffort(session.id, e)}
    />
  {/snippet}
</PromptBox>
