<script lang="ts">
  // The app's update, at the foot of the notices (the side bar's, or where they stand without it): a
  // newer version with "Restart to update", its download with how far it is, the restart, and a
  // failure in words with Try again where trying again can help. Nothing is downloaded before the
  // click; the restart asks about busy chats and unsaved files as a quit does. The cross puts it
  // away until the update changes; Settings › About says the same. Among the notices it has their
  // look, a toast's (StatusCard `notice`).
  import { onDestroy } from 'svelte';
  import { formatBytes } from '$lib/chat/composer';
  import { Button, StatusCard } from '@monolith/design-system';
  import { CircleAlert, CircleArrowUp } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { layout, updates } from '$lib/stores';
  import { canRetry, failureKey } from '$lib/updates/model';
  import { focusInto } from './focus';

  const t = i18n.t;

  /** In the side bar: a piece of the sheet (Notices). */
  let { ground = false }: { ground?: boolean } = $props();

  let notice = $derived(updates.notice);

  /** Put away from the keys: they go into the view, not to the page with the card. */
  function close(): void {
    const at = document.activeElement;
    updates.close();
    if (!(at instanceof HTMLElement) || !at.closest('[data-update-card]')) return;
    at.blur();
    handing?.();
    handing = focusInto(layout.active.id);
  }

  /** The keys on their way into the view (focusInto's cancel): they stop looking when this goes. */
  let handing: (() => void) | undefined;
  onDestroy(() => handing?.());
</script>

{#snippet restart()}
  <Button size="sm" variant="primary" busy={updates.starting} onclick={() => void updates.install()}>
    {t('update.restart')}
  </Button>
{/snippet}

{#snippet received()}
  {#if notice?.kind === 'downloading'}{t('update.received', { bytes: formatBytes(notice.received) })}{/if}
{/snippet}

{#snippet retry()}
  <Button size="sm" busy={updates.starting} onclick={() => void updates.install()}>
    {t('ui.tryAgain')}
  </Button>
{/snippet}

{#if notice?.kind === 'available' || notice?.kind === 'ready'}
  <StatusCard
    {ground}
    notice
    icon={CircleArrowUp}
    title={t(notice.kind === 'available' ? 'update.available' : 'update.ready', { version: notice.version })}
    actions={restart}
    onclose={close}
    data-update-notice={notice.kind}
  />
{:else if notice?.kind === 'downloading'}
  <StatusCard
    {ground}
    notice
    title={t('update.downloading', { version: notice.version })}
    figure={notice.percent === null ? undefined : `${Math.floor(notice.percent)} %`}
    progress={notice.percent}
    progressLabel={t('update.progressLabel')}
    onclose={close}
    data-update-notice="downloading"
    children={notice.percent === null && notice.received > 0 ? received : undefined}
  />
{:else if notice?.kind === 'restarting'}
  <StatusCard
    {ground}
    notice
    title={t('update.restarting', { version: notice.version })}
    data-update-notice="restarting"
  />
{:else if notice?.kind === 'failed'}
  <StatusCard
    {ground}
    notice
    icon={CircleAlert}
    tone="error"
    role="alert"
    title={t('update.failed', { version: notice.version })}
    actions={canRetry(notice.code) ? retry : undefined}
    onclose={close}
    data-update-notice="failed"
  >
    {t(failureKey(notice.code), { reason: notice.message })}
  </StatusCard>
{/if}
