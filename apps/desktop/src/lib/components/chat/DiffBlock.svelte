<script lang="ts">
  // A change of one file: its name, which opens it at the first
  // changed line, the lines it gained and lost, the rows. A finished edit is the CLI's own patch with
  // the file's line numbers; a proposed one is built from the request's strings alone, with unchanged
  // stretches folded. An edit too big to compare here is shown plain until a worker has compared it.
  import { Button, DiffRows, type DiffLine } from '@monolith/design-system';
  import { firstChangedLine, patchCounts, type Hunk } from '$lib/chat/cards';
  import { DIFF_ROW_CAP, diffCounts, foldContext, type EditDiff } from '$lib/cards/diff';
  import { relativePath } from '$lib/chat/tools';
  import { refine } from '$lib/diff/refine';
  import { againstHead, hasDiff } from '$lib/git/diff/changed';
  import { loadSyntax } from '$lib/git/diff/load';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '@monolith/design-system/utils';
  import VisibleText from '../cards/VisibleText.svelte';
  import PathLink from './PathLink.svelte';
  import { chatPaths } from './paths';
  import { patchLines, proposedLines } from './diffLines';

  interface Props {
    path: string;
    cwd?: string | null;
    /** The CLI's own patch of a finished edit. */
    hunks?: readonly Hunk[] | null;
    /** A proposed edit. */
    diff?: EditDiff | null;
    /**
     * It was made: "Diff" shows the file against the last commit, or Edit at the first changed line
     * where git shows no change of it (no repository, committed since).
     */
    finished?: boolean;
    /** The patch is only the start of it. */
    cut?: boolean;
    /** It scrolls from this height, px. */
    max?: number;
    /** So many rows, then "Show all"; null draws all of them, piece by piece. */
    cap?: number | null;
    /** It stands out of the transcript's ground (a step's details) instead of being set into a card. */
    lift?: boolean;
  }

  let {
    path,
    cwd = null,
    hunks = null,
    diff = null,
    finished = false,
    cut = false,
    max,
    cap = DIFF_ROW_CAP,
    lift = false,
  }: Props = $props();
  const t = i18n.t;
  const paths = chatPaths();

  /** The worker's comparison of a large edit. */
  let better = $state.raw<EditDiff['lines'] | null>(null);
  $effect(() => {
    const source = diff;
    better = null;
    if (!source?.refine) return;
    let gone = false;
    void refine(source).then((lines) => {
      if (!gone) better = lines;
    });
    return () => {
      gone = true;
    };
  });

  let lines = $derived(better ?? diff?.lines ?? []);
  /** Folds that were opened, by their place. */
  let unfolded = $state.raw<ReadonlySet<number>>(new Set());
  let rows = $derived<DiffLine[]>(
    hunks ? patchLines(hunks) : proposedLines(foldContext(lines), lines, unfolded, t),
  );
  let counts = $derived(hunks ? patchCounts(hunks) : diffCounts(lines));
  let line = $derived(hunks ? firstChangedLine(hunks) : null);

  function unfold(row: number): void {
    const at = rows[row];
    if (at?.kind === 'fold') unfolded = new Set([...unfolded, at.from]);
  }

  async function showDiff(): Promise<void> {
    const found = await paths?.resolve(path);
    if (!paths || !found || found.isDir) return;
    const shows = await hasDiff(found.root, found.target.path);
    if (shows) againstHead(found.target);
    paths.open(found, shows ? null : line, { mode: shows ? 'diff' : 'edit' });
  }
</script>

<section
  class={['overflow-hidden rounded-md border border-line', lift ? 'surface-card' : 'surface-ground']}
  data-diff-block={rows.length}
>
  <!-- Its words end as far from the right edge as they start from the left; Diff's button stands
       in that inset with its own. -->
  <header
    class={cn(
      'flex min-h-row items-center gap-2 border-b border-line pl-card-in text-label',
      finished && paths ? 'pr-1' : 'pr-card-in',
    )}
    data-diff-head
  >
    <!-- Its folders give way before the file's name. -->
    <PathLink
      {path}
      {line}
      text={relativePath(path, cwd) || t('work.noFile')}
      cut="start"
      class="flex-1 font-mono text-caption"
    />
    {#if diff?.replaceAll}<span class="shrink-0 text-attention">{t('work.replaceAll')}</span>{/if}
    <span class="shrink-0 whitespace-nowrap tabular-nums">
      {#if counts.added}<span class="text-change-add">+{counts.added}</span>{/if}
      {#if counts.removed}<span class="text-change-del">−{counts.removed}</span>{/if}
    </span>
    {#if finished && paths}
      <!-- The head is 30 px and the block clips: the ring is drawn inside. -->
      <Button variant="ghost" size="sm" class="focus-inset" onclick={() => void showDiff()} data-diff-open>
        {t('work.diff')}
      </Button>
    {/if}
  </header>
  <div
    class={cn('py-1', max !== undefined && 'overflow-y-auto')}
    style={max ? `max-height: ${max}px` : undefined}
  >
    <DiffRows
      {rows}
      {path}
      syntax={loadSyntax}
      label={t('work.changesOf', { path })}
      gutter={hunks ? 'both' : 'none'}
      cap={cap ?? undefined}
      onunfold={unfold}
    >
      {#snippet text(content)}<VisibleText text={content} />{/snippet}
    </DiffRows>
  </div>
  {#if cut}
    <p class="border-t border-line px-card-in py-1.5 text-label text-muted">{t('work.patchCut')}</p>
  {/if}
</section>
