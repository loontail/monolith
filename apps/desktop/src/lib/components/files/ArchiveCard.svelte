<script lang="ts">
  // The card of an archive operation in the corner of where it writes (the Files panel, or the
  // archive's tab): while it runs, how far it is with Stop; then how it ended, with Undo, or Open for
  // a new archive. It closes by its cross, by the next operation, or after a while. Changes inside an
  // archive and its password are told the same way.
  import { formatBytes } from '$lib/chat/composer';
  import { Button, StatusCard } from '@monolith/design-system';
  import { CircleAlert, CircleCheck, Undo2 } from '@monolith/design-system/icons';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { SkipReason } from '$lib/ipc/bindings';
  import { archiveOps, type Card } from '$lib/workspace/archiveOps.svelte';

  let {
    card,
    onopen,
    class: className,
  }: {
    card: Card;
    onopen?: (path: string) => void;
    /** Its place's look of the card: its radius where it stands in a corner. */
    class?: string;
  } = $props();
  const t = i18n.t;

  const files = (n: number) => (n === 1 ? t('files.archive.filesOne') : t('files.archive.files', { n }));

  const WHY = new Set([
    'stopped',
    'denied',
    'tooLarge',
    'damaged',
    'unsupported',
    'conflict',
    'inUse',
    'undo',
    'encrypted',
    'exists',
    'notFound',
    'invalid',
  ]);

  let percent = $derived.by(() => {
    if (card.kind !== 'running') return null;
    if (card.totalBytes > 0) return (100 * card.bytes) / card.totalBytes;
    return card.total > 0 ? (100 * card.done) / card.total : null;
  });

  let reasons = $derived.by(() => {
    if (card.kind !== 'done') return '';
    const seen = new Set<SkipReason>(card.done.skipped.map((s) => s.why));
    return [...seen].map((why) => t(`files.archive.reason.${why}` as MessageKey)).join(', ');
  });

  /** How it ended, in sentences: the files, what was replaced or renamed, what was left out. */
  let detail = $derived.by(() => {
    if (card.kind !== 'done') return '';
    const done = card.done;
    if (card.what === 'create' && card.size !== null)
      return t('files.archive.packedInto', {
        files: files(done.files),
        bytes: formatBytes(done.bytes),
        size: formatBytes(card.size),
      });
    const out =
      card.what === 'edit'
        ? [done.files === 1 ? t('files.archive.changedOne') : t('files.archive.changed', { n: done.files })]
        : [`${files(done.files)}.`];
    if (done.replaced > 0)
      out.push(
        card.what === 'add' || card.what === 'edit'
          ? t('files.archive.replacedEntries', { n: done.replaced })
          : done.replaced === 1
            ? t('files.archive.replacedOne')
            : t('files.archive.replaced', { n: done.replaced }),
      );
    if (done.renamed > 0) out.push(t('files.archive.renamed', { n: done.renamed }));
    if (done.skippedCount > 0) out.push(t('files.archive.skipped', { n: done.skippedCount, reasons }));
    if (!done.complete) out.push(t('files.archive.incomplete'));
    if (done.undo === 'partial') out.push(t('files.archive.partialUndo'));
    return out.join(' ');
  });

  let title = $derived.by(() => {
    switch (card.kind) {
      case 'running':
        return t(`files.archive.running.${card.what}` as MessageKey, { target: card.target });
      case 'done':
        return t(`files.archive.done.${card.what}` as MessageKey, { target: card.target });
      case 'failed':
        return card.code === 'stopped' || card.code === 'undo'
          ? t(`files.archive.why.${card.code}` as MessageKey)
          : t(`files.archive.failed.${card.what}` as MessageKey, { target: card.target });
      case 'undone':
        return t('files.archive.undone');
    }
  });
</script>

{#if card.kind === 'running'}
  <StatusCard
    class={className}
    {title}
    figure={percent === null ? undefined : `${Math.floor(percent)} %`}
    progress={percent}
    progressLabel={t('files.archive.progressLabel')}
    data-archive-card="running"
  >
    {#if card.total > 0}
      {t('files.archive.progress', { done: card.done, total: card.total })}{card.name
        ? ` · ${card.name}`
        : ''}
    {:else if card.bytes > 0}
      {t('files.archive.progressBytes', { bytes: formatBytes(card.bytes) })}
    {/if}
    {#snippet actions()}
      <Button
        size="sm"
        variant="quiet"
        busy={card.stopping}
        disabled={card.op === null}
        onclick={() => archiveOps.stop()}
      >
        {t('files.archive.stop')}
      </Button>
    {/snippet}
  </StatusCard>
{:else if card.kind === 'done'}
  {@const done = card.done}
  <StatusCard
    class={className}
    {title}
    icon={CircleCheck}
    tone="ok"
    onclose={() => archiveOps.dismiss()}
    data-archive-card="done"
  >
    {detail}
    {#snippet actions()}
      {#if card.what === 'create' && onopen && done.top[0]}
        {@const made = done.top[0]}
        <Button size="sm" variant="quiet" onclick={() => onopen(made)}>{t('files.archive.open')}</Button>
      {:else if done.undo !== 'none' && card.what !== 'create'}
        <Button size="sm" variant="quiet" icon={Undo2} onclick={() => void archiveOps.undo()}>
          {t('files.archive.undo')}
        </Button>
      {/if}
    {/snippet}
  </StatusCard>
{:else if card.kind === 'failed'}
  <StatusCard
    class={className}
    {title}
    icon={CircleAlert}
    tone={card.code === 'stopped' ? 'fg' : 'error'}
    role={card.code === 'stopped' ? 'status' : 'alert'}
    onclose={() => archiveOps.dismiss()}
    data-archive-card="failed"
  >
    {#if card.code !== 'stopped' && card.code !== 'undo'}
      {t(WHY.has(card.code) ? (`files.archive.why.${card.code}` as MessageKey) : 'files.archive.why.other')}
    {/if}
  </StatusCard>
{:else}
  {@const u = card.undone}
  <StatusCard
    class={className}
    {title}
    icon={CircleCheck}
    tone="ok"
    onclose={() => archiveOps.dismiss()}
    data-archive-card="undone"
  >
    {t('files.archive.undoneWords', { removed: u.removed, restored: u.restored })}
    {#if u.kept > 0}{t('files.archive.undoneKept', { kept: u.kept })}{/if}
  </StatusCard>
{/if}
