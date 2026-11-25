<script lang="ts">
  // Why a chat would lose work, in the quit dialog's row. A command in it is an agent's own words:
  // hidden and reordering characters show as tokens, so the row cannot read as something else.
  import { formatMoment } from '$lib/chat/format';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { QuitReason } from '$lib/quit/model';
  import VisibleText from './cards/VisibleText.svelte';

  let { why }: { why: QuitReason } = $props();
  const t = i18n.t;
</script>

{#if why.kind === 'task'}
  <bdi><VisibleText text={why.title} /></bdi>
  {#if why.more > 0}
    {t('quit.more', { count: why.more })}
  {/if}
{:else if why.kind === 'schedule'}
  {why.at === null ? t('quit.schedule') : t('quit.scheduleAt', { time: formatMoment(why.at) })}
{:else if why.kind === 'needsYou'}
  {t('quit.needsYou')}
{:else if why.kind === 'background'}
  {t('quit.background')}
{:else if why.kind === 'watcher'}
  {t('quit.watcher')}
{:else}
  {t('quit.works')}
{/if}
