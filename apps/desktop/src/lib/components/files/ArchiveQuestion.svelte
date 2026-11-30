<script lang="ts">
  // The question an archive operation asks before it writes, next to the folder it writes into:
  // names that are taken there (Replace sends the old file to the Recycle Bin; Keep both takes the
  // next free name; Skip; Compare opens the archive's file beside the one on disk first, where both
  // are files), entries that unpack to far more than they take up (they come only when ticked),
  // and, for a compressed archive, that all of it is written again. Only the user's click answers;
  // Escape or Cancel writes nothing, and Compare answers nothing.
  import { formatBytes } from '$lib/chat/composer';
  import { Button, Checkbox } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { archiveOps, type Question } from '$lib/workspace/archiveOps.svelte';
  import { namesWords } from '$lib/workspace/archives';

  let { question, folder }: { question: Question; folder: string } = $props();
  const t = i18n.t;

  /** Compare is a chunk of its own (the merge view), asked for by its first click. */
  const compareView = () => import('./ArchiveCompare.svelte');
  let comparing = $state(false);
  let compared = $state(false);
  let sides = $derived(question.plan.compare.length > 0 ? question.sides : null);

  let large = $state(false);
  let plan = $derived(question.plan);
  let taken = $derived(plan.clashCount);
  let inArchive = $derived(question.what === 'add');
  let names = $derived(plan.clashes.slice(0, 3).map((p) => p.slice(p.lastIndexOf('/') + 1)));

  let title = $derived.by(() => {
    if (taken === 0) return t('files.archive.ask.largeTitle');
    if (inArchive)
      return taken === 1
        ? t('files.archive.ask.inArchiveOne', { folder })
        : t('files.archive.ask.inArchive', { n: taken, folder });
    return taken === 1
      ? t('files.archive.ask.titleOne', { folder })
      : t('files.archive.ask.title', { n: taken, folder });
  });

  const more = (n: number) => t('files.archive.more', { n });
  /** The taken names, the first ones by name. */
  let takenWords = $derived(
    taken <= names.length
      ? namesWords(names, t('files.archive.and'), more)
      : `${names.slice(0, 2).join(', ')} ${t('files.archive.and')} ${more(taken - 2)}`,
  );

  /** It takes the focus when it comes: Escape and Tab reach it at once. */
  function focusIn(node: HTMLElement): void {
    node.focus({ preventScroll: true });
  }

  function onkeydown(e: KeyboardEvent): void {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    archiveOps.answer(null);
  }
</script>

<div
  role="alertdialog"
  aria-label={title}
  tabindex="-1"
  class="flex w-[300px] max-w-full flex-col gap-2.5 rounded-lg border border-line-strong surface-card p-3.5 text-base shadow-pop"
  {onkeydown}
  {@attach focusIn}
  data-archive-question
>
  <div class="grid gap-1">
    <span class="font-semibold">{title}</span>
    <span class="text-label text-muted">
      {#if taken > 0}
        {takenWords}.
        {inArchive ? t('files.archive.ask.entry') : t('files.archive.ask.bin')}
      {/if}
      {#if question.rewrite !== null}
        {t('files.archive.ask.rewrite', { size: formatBytes(question.rewrite) })}
      {/if}
    </span>
  </div>
  {#if plan.large.length > 0}
    <Checkbox size="sm" checked={large} onchange={(on) => (large = on)} data-archive-large>
      {t('files.archive.ask.large', {
        names: namesWords(plan.large.slice(0, 2), t('files.archive.and'), more),
      })}
    </Checkbox>
  {/if}
  <div class="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('files.archive.ask.label')}>
    {#if taken > 0}
      <Button size="sm" variant="primary" onclick={() => archiveOps.answer({ clash: 'replace', large })}>
        {t('files.archive.replace')}
      </Button>
      <Button size="sm" variant="quiet" onclick={() => archiveOps.answer({ clash: 'keepBoth', large })}>
        {t('files.archive.keepBoth')}
      </Button>
      <Button size="sm" variant="ghost" onclick={() => archiveOps.answer({ clash: 'skip', large })}>
        {t('files.archive.skip')}
      </Button>
      {#if sides}
        <Button
          size="sm"
          variant="outline"
          class="ml-auto"
          aria-haspopup="dialog"
          onclick={() => {
            compared = true;
            comparing = true;
          }}
          data-archive-compare-open
        >
          {t('files.archive.compare')}
        </Button>
      {/if}
    {:else}
      <Button size="sm" variant="primary" onclick={() => archiveOps.answer({ clash: 'keepBoth', large })}>
        {t('files.archive.extract')}
      </Button>
      <Button size="sm" variant="ghost" onclick={() => archiveOps.answer(null)}>
        {t('files.archive.cancel')}
      </Button>
    {/if}
  </div>
</div>

{#if compared && sides}
  {#await compareView() then { default: ArchiveCompare }}
    <ArchiveCompare
      open={comparing}
      pairs={question.plan.compare}
      {sides}
      onclose={() => (comparing = false)}
    />
  {/await}
{/if}
