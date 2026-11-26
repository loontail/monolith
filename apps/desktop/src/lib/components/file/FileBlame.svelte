<script lang="ts">
  // Who wrote each line last (files-editor.md 2.10), of the file as it is on disk: the name and the age
  // before the first line of a run. Only the lines on screen are drawn. Until FE-3 mounts the Git
  // area's `BlameView`, which has the card of a commit. Double click on a line, or Enter on the one
  // the arrows went to, opens it in Edit.
  import { tick } from 'svelte';
  import { fullText } from '$lib/components/ui';
  import { gitApi, type GitResult } from '$lib/git/api';
  import { i18n } from '$lib/i18n/index.svelte';
  import { layout } from '$lib/stores';
  import { parseOpenedText, workspace } from '$lib/workspace';
  import { blameRows, type BlameRow } from '$lib/workspace/diffLines';
  import { chosenEncoding } from '$lib/workspace/fileFacts';
  import { GitFile } from '$lib/workspace/gitFile.svelte';
  import { openFile } from '$lib/workspace/open';
  import type { FileBodyProps } from './FileTab.svelte';
  import GitState from './GitState.svelte';

  let { tab, doc, visible }: FileBodyProps = $props();
  const t = i18n.t;

  /** Rows drawn above and below what is on screen. */
  const MORE = 20;
  /** The editor's own limit: a longer text has no Blame here. */
  const MAX_BYTES = 20 * 1024 * 1024;
  const PAD = 10;

  const found = new GitFile(
    () => ({ doc, projectId: tab.projectId, visible }),
    async (repo, path): Promise<GitResult<BlameRow[]>> => {
      const blame = await gitApi.gitBlame(repo, path, null);
      if (blame.status === 'error') return blame;
      const root = doc.root?.id ?? '';
      const opened = await workspace.fsOpenText(root, doc.target.path, chosenEncoding(doc.meta), MAX_BYTES);
      if (opened.status === 'error') return opened;
      const text = parseOpenedText(opened.data).text.split(/\r\n|\r|\n/u);
      // The end of the last line starts no other one.
      if (text.at(-1) === '') text.pop();
      return { status: 'ok', data: blameRows(text, blame.data, Date.now()) };
    },
  );
  let rows = $derived(found.view.kind === 'ok' ? found.view.data : []);

  let probe: HTMLElement | undefined = $state();
  let row = $state(21);
  let top = $state(0);
  let height = $state(600);
  $effect(() => {
    if (probe) row = probe.getBoundingClientRect().height || row;
  });
  let from = $derived(Math.max(0, Math.floor((top - PAD) / row) - MORE));
  let to = $derived(Math.min(rows.length, Math.ceil((top + height) / row) + MORE));
  let digits = $derived(String(rows.length).length);

  function openAt(line: number): void {
    if (line > 0 && tab.target)
      openFile(tab.target, null, { mode: 'edit', line, keep: !layout.active.preview, focus: 'editor' });
  }

  function ondblclick(event: MouseEvent): void {
    const el = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-line]') : null;
    openAt(Number(el?.dataset.line));
  }

  // ---- The keys: Tab stops at the lines once, the arrows go through them ----

  let scroller: HTMLElement | undefined = $state();
  /** The line the keys are at (1-based); 0: none yet. It is drawn on its own, so it keeps the focus. */
  let current = $state(0);
  /** The focus is in the lines: the list is no stop of Tab of its own then. */
  let inside = $state(false);

  async function focusLine(n: number): Promise<void> {
    if (!scroller || rows.length === 0) return;
    const line = Math.min(Math.max(1, n), rows.length);
    current = line;
    const y = PAD + (line - 1) * row;
    if (y < scroller.scrollTop) scroller.scrollTop = y;
    else if (y + row > scroller.scrollTop + height) scroller.scrollTop = y + row - height;
    top = scroller.scrollTop;
    await tick();
    scroller.querySelector<HTMLElement>('[data-current-line]')?.focus({ preventScroll: true });
  }

  /** Up, Down, Page Up, Page Down, Home and End go through the lines; Enter opens one in Edit. */
  function onkeydown(event: KeyboardEvent): void {
    if (event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return;
    if (event.key === 'Enter') {
      if (current === 0) return;
      event.preventDefault();
      openAt(current);
      return;
    }
    const page = Math.max(1, Math.floor(height / row) - 1);
    const steps: Record<string, number> = {
      ArrowDown: current + 1,
      ArrowUp: current - 1,
      PageDown: current + page,
      PageUp: current - page,
      Home: 1,
      End: rows.length,
    };
    const to = steps[event.key];
    if (to === undefined) return;
    event.preventDefault();
    void focusLine(to);
  }
</script>

{#snippet blameLine(line: BlameRow)}
  <span class="w-[104px] shrink-0 truncate font-sans text-label text-faint" use:fullText={line.what}>
    {line.who}
  </span>
  <span class="w-(--digits) shrink-0 text-right text-faint tabular-nums select-none" aria-hidden="true">
    {line.line}
  </span>
  <span class="text-fg">{line.text}</span>
{/snippet}

{#if found.view.kind === 'ok'}
  {@const at = current > 0 ? rows[current - 1] : undefined}
  <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions (the lines are one stop of Tab; the pointer's double click and Enter open one in Edit) -->
  <div
    bind:this={scroller}
    class="min-h-0 flex-1 overflow-auto font-mono text-code select-text focus-inset"
    style="--digits: max(24px, {digits}ch)"
    role="group"
    aria-label={t('file.mode.blame')}
    tabindex={inside ? -1 : 0}
    bind:clientHeight={height}
    onscroll={(e) => (top = e.currentTarget.scrollTop)}
    {ondblclick}
    {onkeydown}
    onfocusin={(e) => (inside = e.target !== e.currentTarget)}
    onfocusout={(e) => {
      if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) inside = false;
    }}
    data-file-blame={rows.length}
  >
    <div class="relative w-max min-w-full" style="height: {rows.length * row + 2 * PAD}px">
      <div class="absolute inset-x-0" style="top: {PAD + from * row}px">
        {#each rows.slice(from, to) as line (line.line)}
          {#if line.line === current}
            <div class="h-(--lh-code)" aria-hidden="true"></div>
          {:else}
            <div
              class="flex h-(--lh-code) items-center gap-2.5 px-[18px] whitespace-pre"
              data-line={line.line}
              bind:this={probe}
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
          style="top: {PAD + (current - 1) * row}px"
          tabindex="-1"
          data-line={at.line}
          data-current-line
        >
          {@render blameLine(at)}
        </div>
      {/if}
    </div>
  </div>
{:else}
  <GitState
    view={found.view}
    reading={t('file.blame.reading')}
    failures={{ notTracked: 'file.blame.notTracked', binary: 'file.git.binary', tooLarge: 'file.blame.long' }}
    projectId={tab.projectId}
    root={doc.root}
    onretry={() => void found.read()}
  />
{/if}
