<script lang="ts">
  // The rows of a small diff (a permission card, a step of the transcript). A long file's diff is
  // windowed by Git's `DiffView`, which draws the same rows. Long lines scroll sideways, with their
  // tints. Rows come in pieces, so a diff of some hundred rows never takes a whole frame. The rows of a
  // file the editor has a grammar for are code in the editor's colours, as Git's diff draws them (each
  // side of the rows read as one text, $lib/git/diff/syntax); any other text is plain. Its rows' words
  // stand 14 px from the edge of the card they are in, its border's pixel in (`--diff-side`).
  import { tick, untrack } from 'svelte';
  import { LineWords } from './base/diffWords';
  import { loadSyntax, type Syntax } from '$lib/git/diff/load';
  import type { Line } from '$lib/git/diff/rows';
  import type { DiffColours } from '$lib/git/diff/syntax';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from './base/utils';
  import DiffRow from './DiffRow.svelte';
  import Pressable from './Pressable.svelte';
  import { scrollStop } from './scroll';
  import type { DiffRowsProps } from './types';

  let {
    rows,
    label,
    path = null,
    gutter = 'both',
    cap,
    text,
    onunfold,
    class: className,
    style,
    ...rest
  }: DiffRowsProps = $props();

  const t = i18n.t;
  /** Rows per frame. */
  const PIECE = 40;

  let all = $state(false);
  let list = $state<HTMLElement>();
  let shown = $derived(all || cap === undefined ? rows : rows.slice(0, cap));
  let cut = $derived(shown.length < rows.length);
  /** The words that changed in each changed line, from the line it takes the place of. */
  let changes = $derived(new LineWords(rows));

  // ---- Syntax ----

  /** The module of the colours, once it is loaded; only rows of a file ask for it. */
  let kit = $state.raw<Syntax | null>(null);
  $effect(() => {
    if (!path || kit) return;
    let gone = false;
    void loadSyntax().then(
      (k) => {
        if (!gone) kit = k;
      },
      () => {
        // Plain text: the rows are all there.
      },
    );
    return () => {
      gone = true;
    };
  });
  /** The rows as the lines of a diff, each at its row's place; none where a row is not a line. */
  let byRow = $derived<readonly (Line | undefined)[]>(
    path
      ? rows.map((row, at) =>
          row.kind === 'context' || row.kind === 'add' || row.kind === 'del'
            ? { at, kind: row.kind, old: row.old, new: row.new, text: row.text, noNewline: false, block: -1 }
            : undefined,
        )
      : [],
  );
  /** The lines of the file among the rows. */
  let lines = $derived(byRow.filter((line) => line !== undefined));
  /** The editor's grammar of the file: its rows are code, the unchanged ones not quiet. */
  let grammar = $derived(kit && path && lines.length > 0 ? kit.grammarOf(path, lines) : null);
  /** The colours of the rows; null while there are none. */
  let colours = $state.raw<DiffColours | null>(null);
  /** Counts the sides that were coloured: the rows drawn take their runs again. */
  let painted = $state(0);
  $effect(() => {
    const [k, g, file, all] = [kit, grammar, path, lines];
    if (untrack(() => colours)?.path !== file) colours = null;
    if (!k || !g || !file || all.length === 0) return;
    const job = { stopped: false };
    void k
      .parserOf(g)
      .then((parser) => {
        if (!parser || job.stopped) return;
        const next = new k.DiffColours(file, all);
        // The rows keep the colours they have until a side of the new reading is coloured.
        return next.parse(parser, job, () => {
          colours = next;
          painted++;
        });
      })
      .catch(() => {
        // Plain text: the rows are all there.
      });
    return () => {
      job.stopped = true;
    };
  });
  /** A row's runs, where the file is coloured. */
  function runsOf(at: number) {
    void painted;
    const line = byRow[at];
    return line ? (colours?.runs(line) ?? null) : null;
  }

  /** Wide enough for the longest number. */
  let digits = $derived(
    String(rows.reduce((n, r) => ('old' in r ? Math.max(n, r.old ?? 0, r.new ?? 0) : n), 0)).length,
  );

  /** How many of the shown rows are in the page by now. */
  let mounted = $state(PIECE);
  $effect(() => {
    if (mounted >= shown.length) return;
    const frame = requestAnimationFrame(() => (mounted += PIECE));
    return () => cancelAnimationFrame(frame);
  });

  /** The button goes, and the focus to the first of the rows that come in its place. */
  async function showAll(): Promise<void> {
    const from = shown.length;
    all = true;
    await tick();
    const row = list?.children[from];
    const to = row?.querySelector('button') ?? row;
    if (!(to instanceof HTMLElement)) return;
    if (to === row) {
      to.tabIndex = -1;
      to.addEventListener('blur', () => to.removeAttribute('tabindex'), { once: true });
    }
    to.focus({ preventScroll: true });
  }

  /** The height of the rows that are still to come, so nothing under them moves. */
  let coming = $derived.by(() => {
    const rest = shown.slice(mounted);
    const low = rest.filter((r) => r.kind === 'fold' || r.kind === 'note').length;
    return rest.length === 0 ? null : `calc(${low * 28}px + ${rest.length - low} * var(--lh-code))`;
  });
</script>

<div
  {...rest}
  role="group"
  aria-label={label}
  class={cn('@container overflow-x-auto focus-inset', className)}
  {@attach scrollStop}
  style="--diff-gutter: max(24px, {digits}ch); --diff-side: var(--space-card-in); {style ?? ''}"
>
  <div bind:this={list} class="w-max min-w-full">
    {#each shown.slice(0, mounted) as row, i (i)}
      <DiffRow
        {row}
        {gutter}
        {text}
        runs={runsOf(i)}
        code={grammar !== null}
        changed={changes.of(i)}
        onunfold={onunfold ? () => onunfold(i) : undefined}
      />
    {/each}
  </div>
  {#if coming}<div style="height: {coming}"></div>{/if}
  {#if cut}
    <Pressable
      inset
      class="sticky left-0 flex h-7 w-full items-center border-t border-line px-(--diff-side) text-left text-label text-faint over:bg-hover over:text-fg"
      onclick={showAll}
    >
      {t('ui.showAll')}
    </Pressable>
  {/if}
</div>
