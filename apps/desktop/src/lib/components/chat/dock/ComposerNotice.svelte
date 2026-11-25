<script lang="ts">
  // What the last click did not do: a send that was refused (the card of it until CH-3 makes it a
  // line), or a control that failed.
  import { Notice } from '$lib/components/ui';
  import { CircleAlert } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions, ui } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import RefusalCard from '../../session/RefusalCard.svelte';

  interface Props {
    session: LiveSession;
    /** Signs the chat's own account in again (the dock's: a notice acts on no account itself). */
    onSignIn: () => void;
  }

  let { session, onSignIn }: Props = $props();
  const t = i18n.t;
</script>

{#if session.refusal}
  <RefusalCard
    error={session.refusal}
    chat={session.id}
    busy={session.sending || session.pending !== null}
    {onSignIn}
    onRetry={() => void sessions.send(session.id)}
    onOpenCli={() => ui.openSettings('about')}
    onDismiss={() => sessions.dismissRefusal(session.id)}
  />
{/if}
{#if session.actionError}
  <Notice
    icon={CircleAlert}
    tone="error"
    role="alert"
    onclose={() => sessions.dismissActionError(session.id)}
  >
    <span class="select-text">{t('chat.actionError', { message: session.actionError.message })}</span>
  </Notice>
{/if}
