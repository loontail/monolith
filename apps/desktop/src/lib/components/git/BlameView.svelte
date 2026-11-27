<script lang="ts">
  // Who wrote each line last (docs/design/redesign/git.md 2.7, files-editor.md 2.9, 2.10): the saved file's
  // text (or the text at a commit) with a 104 px cell before the numbers that says "Sam 3 d" on the first
  // line of each run; lines that are not committed have none. Its card comes on hover after 300 ms, on
  // focus, or on a click (Space at the line of the keys), which puts the focus into it. The lines are one
  // stop of Tab: the arrows, Page Up, Page Down, Home and End go through them, and Enter or a double click
  // opens Edit at one. Only the lines on screen are drawn.
  import { tick, untrack } from 'svelte';
  import { EmptyState, ErrorState, LoadingState, Pressable } from '$lib/components/ui';
  import { visibleText } from '$lib/cards/visibleText';
  import { git } from '$lib/git';
  import { gitApi, type BlameCommit, type BlameView as Blame, type GitError } from '$lib/git/api';
  import { blameLines, decodeBlob, textLines, whoOf, type BlameLine } from '$lib/git/blame';
  import { errorOf } from '$lib/git/errors';
  import { minute } from '$lib/git/minute.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { TabTarget } from '$lib/layout/strip';
  import { parseOpenedText, workspace } from '$lib/workspace';
  import { rootOf } from '$lib/workspace/roots';
  import VisibleText from '../cards/VisibleText.svelte';
  import BlameCard from './BlameCard.svelte';

  interface Props {
    repoId: string;
    /** The file's path in the repository. */
    path: string;
    /** A commit: the file as it was there. Without it the saved file. */
    rev?: string | null;
    /** The file in a root: where the saved text is read. */
    target?: TabTarget | null;
    /** The encoding the user chose for the saved text; null: as it was found. */
    encoding?: string | null;
    visible?: boolean;
    /** Opens Edit at a line. */
    onopen?: (line: number) => void;
  }

  let { repoId, path, rev = null, target = null, encoding = null, visible = true, onopen }: Props = $props();
  const t = i18n.t;

  /** The editor's own limit: a longer text has no Blame. */
  const MAX_BYTES = 20 * 1024 * 1024;
  const PAD = 10;
  const MORE = 20;
  const LATE_MS = 150;
  const HOVER_MS = 300;

  type Got =
    | { kind: 'reading' }
    | { kind: 'ok'; lines: BlameLine[] }
    | { kind: 'said'; text: string }
    | { kind: 'failed'; error: GitError };

  let got = $state.raw<Got>({ kind: 'reading' });
  let late = $state(false);
  let turn = 0;

  let repo = $derived(git.repo(repoId) ?? null);
  $effect(() => {
    if (visible && repo) return repo.look('panel');
  });
  $effect(() => {
    if (visible) return minute.follow();
  });

  /** The saved text, or the text at the commit. */
  async function readText(): Promise<{ ok: string } | { said: string } | { error: GitError }> {
    if (rev !== null) {
      const r = await gitApi.gitBlob(repoId, { kind: 'commit', id: rev, path });
      if (r.status === 'error') return { error: r.error };
      const text = decodeBlob(r.data);
      return text === null ? { said: t('git.blame.binary') } : { ok: text };
    }
    const root = target ? await rootOf(target) : null;
    if (!root || !target) return { error: { kind: 'notFound', code: 'gone', message: path } };
    const r = await workspace.fsOpenText(root.id, target.path, encoding, MAX_BYTES);
    if (r.status === 'error') {
      if (r.error.code === 'binary') return { said: t('git.blame.binary') };
      if (r.error.code === 'tooLarge') return { said: t('git.blame.long') };
      return { error: r.error };
    }
    return { ok: parseOpenedText(r.data).text };
  }

  async function read(): Promise<void> {
    const mine = ++turn;
    const timer = setTimeout(() => {
      if (mine === turn && got.kind === 'reading') late = true;
    }, LATE_MS);
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        const [blame, text] = await Promise.all([
          gitApi.gitBlame(repoId, path, rev).catch((e: unknown) => ({
            status: 'error' as const,
            error: errorOf(e),
          })),
          readText().catch((e: unknown) => ({ error: errorOf(e) })),
        ]);
        if (mine !== turn) return;
        if (blame.status === 'error') {
          if (blame.error.code === 'notTracked') got = { kind: 'said', text: t('git.blame.notTracked') };
          else if (blame.error.code !== 'cancelled') got = { kind: 'failed', error: blame.error };
          return;
        }
        if (blame.data.truncated) {
          got = { kind: 'said', text: t('git.blame.long') };
          return;
        }
        if ('said' in text) {
          got = { kind: 'said', text: text.said };
          return;
        }
        if ('error' in text) {
          got = { kind: 'failed', error: text.error };
          return;
        }
        const lines = textLines(text.ok);
        // The file changed between the two reads: once more.
        if (lines.length !== blame.data.lines.length && attempt === 0) continue;
        got = { kind: 'ok', lines: blameLines(lines, blame.data as Blame) };
        return;
      }
    } finally {
      clearTimeout(timer);
      if (mine === turn) late = false;
    }
  }

  /**
   * What makes the blame another: the commit, HEAD, this file's entries in the state, its encoding; and
   * while the saved file differs from HEAD, every read of the state, since a write may keep its counts.
   */
  let key = $derived.by(() => {
    const entries = repo?.detail?.files.filter((e) => e.path === path) ?? [];
    const head = repo?.detail?.brief.head.oid ?? '';
    const changes = entries.map((e) => `${e.group}${e.letter}${e.added}:${e.removed}`).join();
    const written = rev === null && entries.length > 0 ? (repo?.version ?? 0) : '';
    return `${rev ?? ''}|${head}|${changes}|${written}|${encoding ?? ''}`;
  });
  let readKey: string | null = null;
  let readPath: string | null = null;
  $effect(() => {
    const k = key;
    const shown = visible;
    const p = path;
    untrack(() => {
      if (p !== readPath) {
        readPath = p;
        got = { kind: 'reading' };
        top = 0;
        current = 0;
        if (scroller) scroller.scrollTop = 0;
      }
      if (!shown || k === readKey) return;
      readKey = k;
      void read();
    });
  });
  $effect(() => () => void turn++);

  // ---- Lines on screen ----

  let scroller = $state<HTMLElement>();
  let lh = $state(21);
  let top = $state(0);
  let height = $state(600);
  $effect(() => {
    if (!scroller) return;
    const value = parseFloat(getComputedStyle(scroller).getPropertyValue('--lh-code'));
    if (value > 0) lh = value;
  });
  let lines = $derived(got.kind === 'ok' ? got.lines : []);
  let from = $derived(Math.max(0, Math.floor((top - PAD) / lh) - MORE));
  let to = $derived(Math.min(lines.length, Math.ceil((top + height) / lh) + MORE));
  let digits = $derived(String(lines.length).length);
  let widest = $derived(lines.reduce((n, l) => Math.max(n, l.text.length), 0));

  function ondblclick(event: MouseEvent): void {
    const el = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-line]') : null;
    const line = Number(el?.dataset.line);
    if (line > 0) onopen?.(line);
  }

  // ---- The keys ----

  /** The line the keys are at (1-based); 0: none yet. It is drawn on its own, so it keeps the focus. */
  let current = $state(0);
  /** The focus is in the lines: the list is no stop of Tab of its own then. */
  let inside = $state(false);
  let at = $derived(current > 0 ? lines[current - 1] : undefined);

  /** The "who" cell of the line of the keys, where its card hangs. */
  const cellOf = () =>
    scroller?.querySelector<HTMLElement>('[data-current-line] [data-git-blame-cell]') ?? null;

  async function focusLine(n: number): Promise<void> {
    if (!scroller || lines.length === 0) return;
    const line = Math.min(Math.max(1, n), lines.length);
    current = line;
    const y = PAD + (line - 1) * lh;
    if (y < scroller.scrollTop) scroller.scrollTop = y;
    else if (y + lh > scroller.scrollTop + height) scroller.scrollTop = y + lh - height;
    top = scroller.scrollTop;
    await tick();
    scroller.querySelector<HTMLElement>('[data-current-line]')?.focus({ preventScroll: true });
    // The first line of a run is its "who" cell, focused: its card comes as on hover.
    const shown = lines[line - 1];
    const cell = cellOf();
    if (shown?.first && shown.commit && cell) soon(shown.commit, cell);
    else hide();
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return;
    if (event.key === 'Enter' || event.key === ' ') {
      if (!at) return;
      event.preventDefault();
      const cell = cellOf();
      if (event.key === 'Enter') onopen?.(at.line);
      else if (at.commit && cell) show(at.commit, cell, true);
      return;
    }
    const page = Math.max(1, Math.floor(height / lh) - 1);
    const steps: Record<string, number> = {
      ArrowDown: current + 1,
      ArrowUp: current - 1,
      PageDown: current + page,
      PageUp: current - page,
      Home: 1,
      End: lines.length,
    };
    const to = steps[event.key];
    if (to === undefined) return;
    event.preventDefault();
    void focusLine(to);
  }

  // ---- The card ----

  let card = $state.raw<{ commit: BlameCommit; anchor: HTMLElement; focus: boolean } | null>(null);
  let cardOpen = $state(false);
  let timer: ReturnType<typeof setTimeout> | null = null;
  const stop = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };

  function show(commit: BlameCommit, anchor: HTMLElement, focus: boolean): void {
    stop();
    card = { commit, anchor, focus };
    cardOpen = true;
  }

  function soon(commit: BlameCommit, anchor: HTMLElement): void {
    stop();
    timer = setTimeout(() => show(commit, anchor, false), HOVER_MS);
  }

  function leave(): void {
    stop();
    // Room to reach the card.
    timer = setTimeout(() => {
      if (card && !card.focus) cardOpen = false;
    }, HOVER_MS);
  }

  /** The keys left the run: a card that came as on hover goes at once. */
  function hide(): void {
    stop();
    if (card && !card.focus) cardOpen = false;
  }

  $effect(() => () => stop());
</script>

{#snippet blameLine(line: BlameLine)}
  {#if line.first && line.commit}
    {@const commit = line.commit}
    <Pressable
      inset
      tabindex={-1}
      class="w-[104px] shrink-0 truncate rounded-xs text-left font-sans text-label text-faint over:text-fg"
      onpointerenter={(e) => soon(commit, e.currentTarget)}
      onpointerleave={leave}
      onclick={(e) => show(commit, e.currentTarget, true)}
      data-git-blame-cell
      data-git-blame-who={commit.id}
    >
      {whoOf(commit, minute.now)}
    </Pressable>
  {:else}
    <span class="w-[104px] shrink-0" data-git-blame-cell></span>
  {/if}
  <span class="w-(--digits) shrink-0 text-right text-faint tabular-nums select-none" aria-hidden="true">
    {line.line}
  </span>
  <span class="text-fg"><VisibleText text={line.text} /></span>
{/snippet}

<div class="flex min-h-0 min-w-0 flex-1 flex-col" data-git-blame={path}>
  {#if got.kind === 'reading'}
    {#if late}<div class="px-[18px] py-2.5">
        <LoadingState scale="row" text={t('git.blame.reading')} />
      </div>{/if}
  {:else if got.kind === 'said'}
    <div class="px-[18px] py-2.5"><EmptyState scale="row" text={got.text} /></div>
  {:else if got.kind === 'failed'}
    <div class="px-[18px] py-2.5">
      <ErrorState
        scale="row"
        text={t('git.blame.failed', { reason: got.error.message })}
        actions={[{ label: t('git.tryAgain'), onclick: () => void read() }]}
      />
    </div>
  {:else}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions (the lines are one stop of Tab; the pointer's double click and Enter open one in Edit) -->
    <div
      bind:this={scroller}
      bind:clientHeight={height}
      class="min-h-0 flex-1 overflow-auto font-mono text-code select-text focus-inset"
      style="--digits: max(24px, {digits}ch)"
      tabindex={inside ? -1 : 0}
      onscroll={(e) => (top = e.currentTarget.scrollTop)}
      {ondblclick}
      {onkeydown}
      onfocusin={(e) => (inside = e.target !== e.currentTarget)}
      onfocusout={(e) => {
        if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
        inside = false;
        leave();
      }}
      role="group"
      aria-label={t('git.blame.label', { file: visibleText(path) })}
      data-git-blame-lines={lines.length}
    >
      <div
        class="relative"
        style="height: {lines.length * lh +
          2 * PAD}px; width: max(100%, calc(174px + var(--digits) + {widest}ch))"
      >
        <div class="absolute inset-x-0" style="top: {PAD + from * lh}px">
          {#each lines.slice(from, to) as line (line.line)}
            {#if line.line === current}
              <div class="h-(--lh-code)" aria-hidden="true"></div>
            {:else}
              <div
                class="flex h-(--lh-code) items-center gap-2.5 px-[18px] whitespace-pre"
                data-line={line.line}
              >
                {@render blameLine(line)}
              </div>
            {/if}
          {/each}
        </div>
        {#if at}
          <!-- The line of the keys, in its place: the same element wherever the list is scrolled. -->
          <div
            class="absolute inset-x-0 flex h-(--lh-code) items-center gap-2.5 px-[18px] whitespace-pre focus-inset"
            style="top: {PAD + (current - 1) * lh}px"
            tabindex="-1"
            data-line={at.line}
            data-current-line
          >
            {@render blameLine(at)}
          </div>
        {/if}
      </div>
    </div>
  {/if}
  {#if card}
    <BlameCard
      {repoId}
      commit={card.commit}
      anchor={card.anchor}
      focus={card.focus}
      bind:open={cardOpen}
      onpointerenter={stop}
      onpointerleave={leave}
    />
  {/if}
</div>
