<script lang="ts">
  // The question an archive operation asks before it writes: "Replace N files?" (ReplaceFilesDialog)
  // where files of the same name are there (extracting: the old files go to the Recycle Bin; adding,
  // or moving entries inside an archive: the old entries are left out of it), and the files that
  // stay as they are (unsaved edits, protected). Folders merge. With it, the entries that unpack to
  // far more than they take up (they come only when ticked) and, for a compressed archive, that all
  // of it is written again; where no name is taken those are the whole question. A move inside an
  // archive says what stays where it is (a file and a folder of one name, as in the Files tree):
  // "Move here?" where nothing is replaced, Move off where nothing would move. Only the user's click
  // answers; Escape or Cancel writes nothing.
  import { visibleText } from '@monolith/design-system/visibleText';
  import { formatBytes } from '$lib/chat/composer';
  import { Checkbox } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import { archiveOps, type Question } from '$lib/workspace/archiveOps.svelte';
  import { namesWords } from '$lib/workspace/archives';
  import ReplaceFilesDialog from './ReplaceFilesDialog.svelte';

  let { question, folder }: { question: Question; folder: string } = $props();
  const t = i18n.t;

  let large = $state(false);
  let plan = $derived(question.plan);
  let taken = $derived(plan.clashCount);
  let inArchive = $derived(question.what === 'add' || question.what === 'edit');
  /** Entries moved inside the archive. */
  let moving = $derived(question.what === 'edit');

  /** A path as shown below the folder the files go into. */
  const below = (path: string): string => {
    const base = question.folder;
    return base && path.toLowerCase().startsWith(`${base.toLowerCase()}/`)
      ? path.slice(base.length + 1)
      : path;
  };
  const more = (n: number) => t('files.archive.more', { n });
  let kept = $derived.by(() => {
    if (moving) {
      // What a move leaves where it is, by its name (as the Files tree says it).
      const names = plan.kept.map((p) => visibleText(p.slice(p.lastIndexOf('/') + 1)));
      if (names.length === 0) return undefined;
      return names.length === 1
        ? t('files.move.keptOne', { name: names[0] ?? '' })
        : t('files.move.kept', {
            names: namesWords(names, t('files.archive.and'), more),
            count: names.length,
          });
    }
    const names = plan.kept.map(below);
    if (names.length === 0) return undefined;
    return names.length === 1
      ? t('files.replace.keptOne', { name: names[0] ?? '' })
      : t('files.replace.kept', { names: namesWords(names, t('files.archive.and'), more) });
  });
  let title = $derived(
    taken > 0 ? undefined : moving ? t('files.moveTitle') : t('files.archive.ask.largeTitle'),
  );
  let confirm = $derived(
    taken > 0 ? undefined : moving ? t('files.moveConfirm') : t('files.archive.extract'),
  );
</script>

<ReplaceFilesDialog
  open
  names={plan.clashes.map(below)}
  count={taken}
  where={folder}
  note={inArchive ? t('files.archive.ask.entry') : t('files.archive.ask.bin')}
  {kept}
  {title}
  {confirm}
  blocked={moving && plan.files === 0}
  onreplace={() => archiveOps.answer({ large })}
  oncancel={() => archiveOps.answer(null)}
>
  {#if question.rewrite !== null}
    <p class="text-muted">{t('files.archive.ask.rewrite', { size: formatBytes(question.rewrite) })}</p>
  {/if}
  {#if plan.large.length > 0}
    <Checkbox size="sm" checked={large} onchange={(on) => (large = on)} data-archive-large>
      {t('files.archive.ask.large', {
        names: namesWords(plan.large.slice(0, 2), t('files.archive.and'), more),
      })}
    </Checkbox>
  {/if}
</ReplaceFilesDialog>
