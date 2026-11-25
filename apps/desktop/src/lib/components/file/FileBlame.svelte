<script lang="ts">
  // Who wrote each line last (files-editor.md 2.10), of the file as it is on disk: the name and the age
  // before the first line of a run. Only the lines on screen are drawn. Until FE-3 mounts the Git
  // area's `BlameView`, which has the card of a commit. Double click on a line opens it in Edit.
  import { fullText } from '$lib/components/ui';
  import { gitApi, type GitResult } from '$lib/git/api';
  import { i18n } from '$lib/i18n/index.svelte';
  import { layout } from '$lib/stores';
  import { parseOpenedText, workspace } from '$lib/workspace';
  import { blameRows, type BlameRow } from '$lib/workspace/diffLines';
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
      const encoding = doc.meta?.source === 'requested' ? doc.meta.encoding : null;
      const opened = await workspace.fsOpenText(root, doc.target.path, encoding, MAX_BYTES);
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

  function ondblclick(event: MouseEvent): void {
    const el = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-line]') : null;
    const line = Number(el?.dataset.line);
    if (line > 0 && tab.target)
      openFile(tab.target, null, { mode: 'edit', line, keep: !layout.active.preview, focus: 'editor' });
  }
</script>

{#if found.view.kind === 'ok'}
  <!-- svelte-ignore a11y_no_static_element_interactions (a shortcut of the pointer: Edit is a chip) -->
  <div
    class="min-h-0 flex-1 overflow-auto font-mono text-code select-text"
    style="--digits: max(24px, {digits}ch)"
    bind:clientHeight={height}
    onscroll={(e) => (top = e.currentTarget.scrollTop)}
    {ondblclick}
    data-file-blame={rows.length}
  >
    <div class="relative w-max min-w-full" style="height: {rows.length * row + 2 * PAD}px">
      <div class="absolute inset-x-0" style="top: {PAD + from * row}px">
        {#each rows.slice(from, to) as line (line.line)}
          <div
            class="flex h-(--lh-code) items-center gap-2.5 px-[18px] whitespace-pre"
            data-line={line.line}
            bind:this={probe}
          >
            <span
              class="w-[104px] shrink-0 truncate font-sans text-label text-faint"
              use:fullText={line.what}
            >
              {line.who}
            </span>
            <span
              class="w-(--digits) shrink-0 text-right text-faint tabular-nums select-none"
              aria-hidden="true"
            >
              {line.line}
            </span>
            <span class="text-fg">{line.text}</span>
          </div>
        {/each}
      </div>
    </div>
  </div>
{:else}
  <GitState
    view={found.view}
    reading={t('file.blame.reading')}
    failures={{ notTracked: 'file.blame.notTracked', binary: 'file.git.binary', tooLarge: 'file.blame.long' }}
    onretry={() => void found.read()}
  />
{/if}
