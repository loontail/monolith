<script lang="ts">
  // The dock's notice: what the last click did not do, one at a
  // time, the newest first: a refused send, a control that failed (a pick, a queue action), a file
  // that cannot be attached, or Monolith's own trouble with the chat. Each closes; none names or
  // offers another account.
  import { Notice } from '@monolith/design-system';
  import { CircleAlert, ShieldAlert } from '@monolith/design-system/icons';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import type { CommandError } from '$lib/runtime/types';
  import { accounts, sessions, ui } from '$lib/stores';
  import type { BannerCode } from '$lib/stores/alerts.svelte';
  import type { LiveSession, SessionAction } from '$lib/stores/sessions.svelte';
  import { programPage } from '../../accounts/program';
  import { keyOf, Newest } from './newest.svelte';
  import RefusalNotice from './RefusalNotice.svelte';

  interface Props {
    chat: SessionListItem;
    session: LiveSession;
    /** Signs the chat's own account in again (the dock's: a notice acts on no account itself). */
    onSignIn: () => void;
  }

  let { chat, session, onSignIn }: Props = $props();
  const t = i18n.t;

  type Item =
    | { key: string; kind: 'refusal'; error: CommandError }
    | { key: string; kind: 'action'; error: CommandError; action: SessionAction | null }
    | { key: string; kind: 'file'; text: string }
    | { key: string; kind: 'banner'; code: BannerCode };

  let items = $derived.by((): Item[] => {
    const out: Item[] = [];
    if (session.refusal)
      out.push({ key: keyOf('refusal', session.refusal), kind: 'refusal', error: session.refusal });
    if (session.actionError)
      out.push({
        key: keyOf('action', session.actionError),
        kind: 'action',
        error: session.actionError,
        action: session.failedAction,
      });
    const problem = session.parts.view.problem;
    if (problem) out.push({ key: keyOf('file', problem), kind: 'file', text: problem.text });
    const banner = session.parts.alerts.banner;
    if (banner) out.push({ key: `banner:${banner}`, kind: 'banner', code: banner });
    return out;
  });
  const newest = new Newest(() => items);
  let top = $derived(newest.top);

  const FAILED: Partial<Record<SessionAction, MessageKey>> = {
    model: 'composer.failed.model',
    mode: 'composer.failed.mode',
    effort: 'composer.failed.effort',
  };

  function actionText(error: CommandError, action: SessionAction | null): string {
    if (error.code === 'notQueued') return t('queue.read', { agent: t('line.agent') });
    const key = action ? FAILED[action] : undefined;
    return t(key ?? 'chat.actionError', { message: error.message });
  }

  let account = $derived(accounts.view(chat.session.profileId)?.profile.label ?? chat.profileLabel);
</script>

{#if top?.kind === 'refusal'}
  <RefusalNotice
    error={top.error}
    {account}
    busy={session.sending || session.pending !== null}
    idle={() => sessions.idleChats(chat.session.profileId)}
    onsignin={onSignIn}
    onretry={() => void sessions.send(session.id)}
    onprogram={() => void programPage()}
    onstopidle={(ids) => void sessions.stopIdleAndSend(session.id, chat.session.profileId, ids)}
    onstop={() => void sessions.endBackgroundWork(session.id)}
    onnewchat={() => ui.newChat(chat.session.projectId)}
    onclose={() => sessions.dismissRefusal(session.id)}
  />
{:else if top?.kind === 'action'}
  <Notice
    icon={CircleAlert}
    tone="error"
    role="alert"
    onclose={() => sessions.dismissActionError(session.id)}
    data-dock-plate
  >
    <span class="select-text">{actionText(top.error, top.action)}</span>
  </Notice>
{:else if top?.kind === 'file'}
  <Notice
    icon={CircleAlert}
    tone="attention"
    onclose={() => (session.parts.view.problem = null)}
    data-dock-plate
  >
    {top.text}
  </Notice>
{:else if top?.kind === 'banner'}
  <Notice
    icon={ShieldAlert}
    tone="error"
    role="alert"
    action={session.running
      ? {
          label: t('composer.banner.stop'),
          busy: session.pending === 'stop',
          onclick: () => void sessions.stop(session.id),
        }
      : undefined}
    onclose={() => (session.parts.alerts.banner = null)}
    data-warning-banner={top.code}
    data-dock-plate
  >
    {top.code === 'internalError'
      ? t('composer.banner.internalError')
      : t('composer.banner.runtimeFilesChanged')}
  </Notice>
{/if}
