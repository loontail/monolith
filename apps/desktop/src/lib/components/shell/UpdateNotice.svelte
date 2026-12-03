<script lang="ts">
  // The app's update, at the foot of the notices (the side bar's, or where they stand without it): a
  // newer version with "Restart to update", its download with how far it is, the restart, and a
  // failure in words with Try again where trying again can help. Nothing is downloaded before the
  // click; the restart asks about busy chats and unsaved files as a quit does. The cross puts it
  // away until the update changes; Settings › About says the same. It lies flat among the notices,
  // as they do: their stack scrolls and would cut a shadow at its foot.
  import { formatBytes } from '$lib/chat/composer';
  import { Button, StatusCard } from '$lib/components/ui';
  import { CircleAlert, CircleArrowUp } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { updates } from '$lib/stores';
  import { canRetry, failureKey } from '$lib/updates/model';

  const t = i18n.t;

  /** In the side bar: a piece of the sheet (Notices). */
  let { class: className }: { class?: string } = $props();

  let notice = $derived(updates.notice);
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
    class={className}
    flat
    icon={CircleArrowUp}
    title={t(notice.kind === 'available' ? 'update.available' : 'update.ready', { version: notice.version })}
    actions={restart}
    onclose={() => updates.close()}
    data-update-notice={notice.kind}
  />
{:else if notice?.kind === 'downloading'}
  <StatusCard
    class={className}
    flat
    title={t('update.downloading', { version: notice.version })}
    figure={notice.percent === null ? undefined : `${Math.floor(notice.percent)} %`}
    progress={notice.percent}
    progressLabel={t('update.progressLabel')}
    onclose={() => updates.close()}
    data-update-notice="downloading"
    children={notice.percent === null && notice.received > 0 ? received : undefined}
  />
{:else if notice?.kind === 'restarting'}
  <StatusCard
    class={className}
    flat
    title={t('update.restarting', { version: notice.version })}
    data-update-notice="restarting"
  />
{:else if notice?.kind === 'failed'}
  <StatusCard
    class={className}
    flat
    icon={CircleAlert}
    tone="error"
    role="alert"
    title={t('update.failed', { version: notice.version })}
    actions={canRetry(notice.code) ? retry : undefined}
    onclose={() => updates.close()}
    data-update-notice="failed"
  >
    {t(failureKey(notice.code), { reason: notice.message })}
  </StatusCard>
{/if}
