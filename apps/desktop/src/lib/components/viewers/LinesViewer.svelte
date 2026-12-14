<script lang="ts">
  // Large texts and logs: the core indexes the lines (`fs_line_index`,
  // a 1 GB log in well under a second) and hands out 500 at a time (`fs_read_lines`); only the lines
  // in view are in the page. ANSI colours are drawn, every other escape sequence is dropped. The bar:
  // Follow keeps the end in view, a line to go to, Wrap breaks long lines (their height is reckoned
  // from their length, so a wrapped log of millions of lines still scrolls). A new version on disk
  // (the open-files store's watcher) is indexed again, at the same place or at the end with Follow.
  // JSON Lines read here too.
  import { untrack } from 'svelte';
  import { IconButton, Input, scrollStop, sideScroll } from '@monolith/design-system';
  import { ArrowDownToLine, TextWrap } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { look } from '@monolith/design-system/theme';
  import { canvasFont } from '@monolith/design-system/typography';
  import { cn } from '@monolith/design-system/utils';
  import { workspace } from '$lib/workspace';
  import { ansiInk, ansiLine, ansiStart, type AnsiRun } from '$lib/workspace/ansi';
  import { extensionOf } from '$lib/workspace/preview';
  import BarGap from './BarGap.svelte';
  import CannotShow from './CannotShow.svelte';
  import type { ViewerProps } from './types';
  import ViewerBar from './ViewerBar.svelte';

  let { root, target, stat, line = null, onfacts }: ViewerProps = $props();
  const t = i18n.t;

  const ROW = 20;
  const CHUNK = 500;
  /** Room under the last line for the bar. */
  const ROOM = 72;

  let total = $state(0);
  let encoding = $state('');
  let failed = $state<string | null>(null);
  let chunks = $state.raw<Record<number, AnsiRun[][]>>({});
  let scrollTop = $state(0);
  let height = $state(400);
  let width = $state(800);
  let follow = $state(untrack(() => extensionOf(target.path) === 'log'));
  let wrap = $state(false);
  /** The line a link or the bar asked for, marked. */
  let marked = $state<number | null>(untrack(() => line));
  let goTo = $state('');
  let scroller = $state<HTMLElement | undefined>();
  /** One character of the code font, px. */
  let charWidth = $state(7.5);
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- which chunks were asked for, not state
  let asked = new Set<number>();

  async function index(): Promise<boolean> {
    try {
      const r = await workspace.fsLineIndex(root.id, target.path);
      if (r.status !== 'ok') {
        failed = r.error.code === 'binary' ? t('layout.viewer.binary') : t('layout.viewer.failed');
        return false;
      }
      failed = null;
      total = r.data.lines;
      encoding = r.data.encoding;
      return true;
    } catch {
      failed = t('layout.viewer.failed');
      return false;
    }
  }

  async function chunk(n: number): Promise<void> {
    if (asked.has(n)) return;
    asked.add(n);
    try {
      const r = await workspace.fsReadLines(root.id, target.path, n * CHUNK, CHUNK);
      if (r.status !== 'ok') return;
      const style = ansiStart();
      // Every line through the parser: it also shows control characters as tokens.
      const lines = r.data.lines.map((text) => ansiLine(text, style));
      chunks = { ...chunks, [n]: lines };
      if (r.data.total > total) total = r.data.total;
    } catch {
      asked.delete(n);
    }
  }

  // ---- Where each line stands ----

  /**
   * The number column's width for `n` lines: its numbers start 18 px in and the text 24 px after
   * them, as in the editor (the file's name over them starts there too), right-aligned in at least
   * the editor's 24 px.
   */
  function gutterOf(n: number): number {
    return 18 + Math.max(24, Math.ceil(String(n).length * charWidth)) + 24;
  }

  /** Characters a line of the text area holds while wrapping. */
  let columns = $derived(Math.max(8, Math.floor((width - gutterOf(total) - 32) / charWidth)));
  /** Rows of each loaded chunk's lines (1 each without Wrap), and the chunks' tops. */
  let layout = $derived.by(() => {
    const count = Math.ceil(total / CHUNK);
    const rows: Record<number, Int32Array> = {};
    const tops = new Float64Array(count + 1);
    for (let c = 0; c < count; c++) {
      const size = Math.min(CHUNK, total - c * CHUNK);
      const lines = wrap ? chunks[c] : undefined;
      let sum = size;
      if (lines) {
        const own = new Int32Array(size);
        sum = 0;
        for (let i = 0; i < size; i++) {
          const length = (lines[i] ?? []).reduce((n, run) => n + run.text.length, 0);
          own[i] = Math.max(1, Math.ceil(length / columns));
          sum += own[i] ?? 1;
        }
        rows[c] = own;
      }
      tops[c + 1] = (tops[c] ?? 0) + sum * ROW;
    }
    return { rows, tops, height: tops[count] ?? 0 };
  });

  /** The top of line `i` (0-based), px. */
  function topOf(i: number): number {
    const c = Math.floor(i / CHUNK);
    let y = layout.tops[c] ?? 0;
    const own = layout.rows[c];
    for (let k = c * CHUNK; k < i; k++) y += (own?.[k - c * CHUNK] ?? 1) * ROW;
    return y;
  }

  /** The line at `y` px. */
  function lineAt(y: number): number {
    const tops = layout.tops;
    let lo = 0;
    let hi = Math.max(0, tops.length - 2);
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((tops[mid] ?? 0) <= y) lo = mid;
      else hi = mid - 1;
    }
    const own = layout.rows[lo];
    let at = tops[lo] ?? 0;
    const end = Math.min(total, (lo + 1) * CHUNK);
    for (let i = lo * CHUNK; i < end; i++) {
      const h = (own?.[i - lo * CHUNK] ?? 1) * ROW;
      if (at + h > y) return i;
      at += h;
    }
    return Math.max(0, end - 1);
  }

  let from = $derived(Math.max(0, lineAt(scrollTop) - 20));
  let to = $derived(Math.min(total, lineAt(scrollTop + height) + 20));
  $effect(() => {
    for (let c = Math.floor(from / CHUNK); c <= Math.floor(Math.max(from, to - 1) / CHUNK); c++)
      void chunk(c);
  });
  let shown = $derived(Array.from({ length: Math.max(0, to - from) }, (_, k) => from + k));
  let gutter = $derived(gutterOf(total));

  // ---- Moving ----

  function toEnd(): void {
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  }

  function reveal(n: number): void {
    if (!scroller || n < 1) return;
    marked = n;
    scroller.scrollTop = Math.max(0, topOf(Math.min(total, n) - 1) - height / 3);
  }

  function jump(): void {
    const n = Number.parseInt(goTo, 10);
    if (Number.isFinite(n) && n >= 1) {
      follow = false;
      reveal(n);
    }
  }

  function onscroll(e: Event & { currentTarget: HTMLElement }): void {
    const el = e.currentTarget;
    scrollTop = el.scrollTop;
    // Scrolling up from the end stops following.
    if (follow && el.scrollTop + el.clientHeight < el.scrollHeight - ROOM - ROW * 2) follow = false;
  }

  // The first index, and again for each version on disk: what was read goes, the place stays.
  let first = true;
  $effect(() => {
    void stat.version.tag;
    untrack(() => {
      asked = new Set();
      void index().then((ok) => {
        if (!ok) return;
        // The lines on screen read again; the others when they come into view.
        for (let c = Math.floor(from / CHUNK); c <= Math.floor(Math.max(from, to - 1) / CHUNK); c++)
          void chunk(c);
        if (first && line && line > 0) queueMicrotask(() => reveal(line));
        else if (follow) queueMicrotask(toEnd);
        first = false;
      });
    });
  });

  // The code font's width, for Wrap: measured in the scroller's own font.
  $effect(() => {
    void look.codeFont;
    void look.textSize;
    if (!scroller) return;
    const ctx = document.createElement('canvas').getContext('2d');
    if (!ctx) return;
    ctx.font = canvasFont(getComputedStyle(scroller));
    charWidth = ctx.measureText('x'.repeat(100)).width / 100 || 7.5;
  });

  $effect(() => {
    onfacts?.(
      total > 0
        ? [
            { key: 'viewer.fact.lines', value: total.toLocaleString() },
            ...(encoding ? [{ key: 'viewer.fact.encoding' as const, value: encoding }] : []),
          ]
        : [],
    );
  });
</script>

<div class="flex h-full min-h-0 flex-col" data-lines-viewer>
  {#if failed}
    <CannotShow {root} path={target.path} {stat} text={failed} failed />
  {:else}
    <div class="relative min-h-0 flex-1">
      <div
        bind:this={scroller}
        bind:clientHeight={height}
        bind:clientWidth={width}
        class="absolute inset-0 overflow-auto font-mono text-code select-text focus-inset"
        {@attach scrollStop}
        {@attach sideScroll}
        {onscroll}
      >
        <!-- Its first line 10 px under the head's line, as the editor's. -->
        <div
          class={cn('relative mt-2.5', wrap ? 'w-full' : 'min-w-full')}
          style:height="{layout.height + ROOM}px"
        >
          {#each shown as i (i)}
            {@const runs = chunks[Math.floor(i / CHUNK)]?.[i % CHUNK]}
            {@const rows = layout.rows[Math.floor(i / CHUNK)]?.[i % CHUNK] ?? 1}
            <div
              class={cn(
                'absolute left-0 flex',
                wrap ? 'w-full' : 'w-max min-w-full',
                marked === i + 1 && 'bg-selected',
              )}
              style:top="{topOf(i)}px"
              style:height="{rows * ROW}px"
              data-line={i + 1}
            >
              <span
                class="sticky left-0 shrink-0 surface-ground pr-6 text-right text-faint tabular-nums select-none"
                style:width="{gutter}px"
                data-gutter
              >
                {i + 1}
              </span>
              <!-- prettier-ignore -->
              <span class={cn('min-w-0 pr-6 text-fg', wrap ? 'break-all whitespace-pre-wrap' : 'whitespace-pre')}>{#if runs}{#each runs as run, j (j)}{@const ink = ansiInk(run, look.theme)}<span style:color={ink.color} style:background-color={ink.background} style:font-weight={run.bold ? 'var(--weight-semibold)' : undefined} style:font-style={run.italic ? 'italic' : undefined} style:text-decoration={run.underline ? 'underline' : undefined}>{run.text}</span>{/each}{/if}</span>
            </div>
          {/each}
        </div>
      </div>
      <ViewerBar label={t('viewer.bar.lines')}>
        <IconButton
          size="md"
          icon={ArrowDownToLine}
          label={t('preview.lines.follow')}
          active={follow}
          onclick={() => {
            follow = !follow;
            if (follow) toEnd();
          }}
          data-follow={follow}
        />
        <IconButton
          size="md"
          icon={TextWrap}
          label={t('viewer.bar.wrap')}
          active={wrap}
          onclick={() => (wrap = !wrap)}
        />
        <BarGap />
        <Input
          size="sm"
          class="w-field-sm"
          inputmode="numeric"
          bind:value={goTo}
          placeholder={t('viewer.bar.goToLine')}
          aria-label={t('viewer.bar.goToLine')}
          onkeydown={(e) => {
            if (e.key === 'Enter') jump();
          }}
          data-go-to-line
        />
      </ViewerBar>
    </div>
  {/if}
</div>
