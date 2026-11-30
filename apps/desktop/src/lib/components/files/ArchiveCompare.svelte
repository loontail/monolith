<script lang="ts">
  // Compare, from an archive's question about a taken name: the archive's file on the left, the
  // file of the same name on disk on the right, both read-only and marked as Compare marks them.
  // Files that are not text show their sizes and whether their bytes are the same. With several
  // taken names a list above picks the one shown. Closing it leaves the question to be answered;
  // nothing here writes.
  import { formatBytes } from '$lib/chat/composer';
  import { Button, Dialog, LoadingState, Select } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ClashPair } from '$lib/ipc/bindings';
  import { workspace } from '$lib/workspace';
  import { type Compared, compareSides } from '$lib/workspace/archiveCompare';
  import type { CompareSides } from '$lib/workspace/archiveOps.svelte';
  import TextCompare from '../file/TextCompare.svelte';

  interface Props {
    open: boolean;
    pairs: readonly ClashPair[];
    sides: CompareSides;
    onclose: () => void;
  }

  let { open, pairs, sides, onclose }: Props = $props();
  const t = i18n.t;

  let at = $state(0);
  let pair = $derived(pairs[Math.min(at, pairs.length - 1)]);
  let name = $derived(pair ? pair.path.slice(pair.path.lastIndexOf('/') + 1) : '');
  let shown = $state.raw<Compared | null>(null);

  $effect(() => {
    const asked = pair;
    if (!open || !asked) return;
    let alive = true;
    shown = null;
    const archive = { root: sides.archive.root.id, path: sides.archive.path };
    compareSides(workspace, archive, sides.disk.id, asked).then(
      (c) => {
        if (alive) shown = c;
      },
      () => {
        if (alive) shown = { kind: 'failed', code: null };
      },
    );
    return () => {
      alive = false;
    };
  });
</script>

<Dialog
  {open}
  title={t('files.archive.compare.title', { name })}
  size="terminal"
  class="w-[min(1160px,calc(100vw-48px))]"
  onclose={() => onclose()}
  data-archive-compare-dialog
>
  {#if pairs.length > 1}
    <Select
      label={t('files.archive.compare.pick')}
      value={String(at)}
      items={pairs.map((p, i) => ({ value: String(i), label: p.path }))}
      width={420}
      onchange={(v: string) => (at = Number(v))}
    />
  {/if}
  <div
    class="h-[min(560px,calc(100vh-280px))] min-h-[220px] shrink-0 overflow-hidden rounded-md border border-line"
    data-archive-compare={shown?.kind ?? 'loading'}
  >
    {#if shown === null}
      <LoadingState scale="panel" text={t('files.archive.compare.reading')} />
    {:else if shown.kind === 'text'}
      {#key shown}
        <TextCompare
          a={shown.a}
          b={shown.b}
          aLabel={t('files.archive.compare.archive')}
          bLabel={t('files.archive.compare.disk')}
          {name}
        />
      {/key}
    {:else}
      <div class="grid h-full place-content-center gap-1 p-6 text-center text-muted">
        {#if shown.kind === 'bytes'}
          <p>
            {t('files.archive.compare.bytes', { archive: formatBytes(shown.a), disk: formatBytes(shown.b) })}
          </p>
          {#if shown.same !== null}
            <p class="text-fg">
              {shown.same ? t('files.archive.compare.bytesSame') : t('files.archive.compare.bytesDiffer')}
            </p>
          {/if}
        {:else if shown.code === 'tooLarge'}
          <p>{t('files.archive.compare.tooLarge')}</p>
        {:else}
          <p>{t('files.archive.compare.failed')}</p>
        {/if}
      </div>
    {/if}
  </div>
  {#if shown?.kind === 'text' && shown.same}
    <p class="text-label text-muted" data-archive-compare-same>{t('files.archive.compare.same')}</p>
  {/if}
  {#snippet actions()}
    <Button variant="quiet" onclick={() => onclose()} data-safe>{t('common.close')}</Button>
  {/snippet}
</Dialog>
