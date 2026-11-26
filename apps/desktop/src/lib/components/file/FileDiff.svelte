<script lang="ts">
  // A file against the last commit (files-editor.md 2.9), as it is on disk: what was added and removed,
  // unified, between a few lines that stayed. Until FE-3 mounts the Git area's `DiffView`, which has
  // the line actions. Double click on a line, or Enter on the one the arrows went to, opens it in Edit.
  import { DiffRows, EmptyState } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { layout } from '$lib/stores';
  import { diffLines, lineAt } from '$lib/workspace/diffLines';
  import { GitFile, workDiff } from '$lib/workspace/gitFile.svelte';
  import { openFile } from '$lib/workspace/open';
  import type { FileBodyProps } from './FileTab.svelte';
  import GitState from './GitState.svelte';

  let { tab, doc, visible }: FileBodyProps = $props();
  const t = i18n.t;

  /** Rows drawn before "Show all". */
  const CAP = 2000;

  const found = new GitFile(() => ({ doc, projectId: tab.projectId, visible }), workDiff);
  let diff = $derived(found.view.kind === 'ok' ? found.view.data : null);
  let rows = $derived(diff ? diffLines(diff) : []);
  /** What stands in place of the rows. */
  let instead = $derived.by(() => {
    switch (diff?.what) {
      case 'binary':
        return t('file.git.binary');
      case 'protected':
        return t('file.state.refused');
      case 'notDownloaded':
        return t('file.git.notDownloaded');
      case 'submodule':
        return t('file.git.submodule');
      default:
        return diff && rows.length === 0 ? t('file.diff.clean') : null;
    }
  });

  let scroller: HTMLElement | undefined = $state();
  /** A row has the focus: the rows are one stop of Tab, and the arrows move through them. */
  let inRows = $state(false);

  /** Edit at the line `row` stands for (a removed one: where the next line that stayed is). */
  function openAt(row: Element): void {
    const all = [...(scroller?.querySelectorAll('[data-diff]') ?? [])];
    const line = lineAt(rows, all.indexOf(row));
    if (line !== null && tab.target)
      openFile(tab.target, null, { mode: 'edit', line, keep: !layout.active.preview, focus: 'editor' });
  }

  function ondblclick(event: MouseEvent): void {
    const row = event.target instanceof Element ? event.target.closest('[data-diff]') : null;
    if (row) openAt(row);
  }

  /** Up, Down, Page Up, Page Down, Home and End go through the lines; Enter opens one in Edit. */
  function onkeydown(event: KeyboardEvent & { currentTarget: HTMLElement }): void {
    if (event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return;
    const list = [
      ...event.currentTarget.querySelectorAll<HTMLElement>('[data-diff]:not([data-diff="hunk"])'),
    ];
    const at = document.activeElement instanceof HTMLElement ? list.indexOf(document.activeElement) : -1;
    if (event.key === 'Enter') {
      const row = list[at];
      if (!row) return;
      event.preventDefault();
      openAt(row);
      return;
    }
    const page = Math.max(1, Math.floor((scroller?.clientHeight ?? 0) / (list[0]?.offsetHeight || 21)) - 1);
    const steps: Record<string, number> = {
      ArrowDown: at + 1,
      ArrowUp: at - 1,
      PageDown: at + page,
      PageUp: at - page,
      Home: 0,
      End: list.length - 1,
    };
    const to = steps[event.key];
    if (to === undefined) return;
    event.preventDefault();
    const row = list[Math.min(Math.max(0, to), list.length - 1)];
    if (!row) return;
    row.tabIndex = -1;
    row.focus({ preventScroll: true });
    row.scrollIntoView?.({ block: 'nearest' });
  }
</script>

{#if instead !== null}
  <EmptyState scale="page" text={instead} />
{:else if diff}
  <!-- svelte-ignore a11y_no_static_element_interactions (a shortcut of the pointer: Enter does it too) -->
  <div
    bind:this={scroller}
    class="min-h-0 flex-1 overflow-y-auto py-2.5"
    {ondblclick}
    data-file-diff={rows.length}
  >
    <DiffRows
      {rows}
      label={t('file.mode.diff')}
      cap={CAP}
      tabindex={inRows ? -1 : 0}
      {onkeydown}
      onfocusin={(e) => (inRows = e.target !== e.currentTarget)}
      onfocusout={(e) => {
        if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) inRows = false;
      }}
      class="focus-inset"
      data-measure="diff"
    />
    {#if diff.truncated}
      <p class="px-[18px] py-2 text-label text-muted">{t('file.diff.truncated')}</p>
    {/if}
  </div>
{:else}
  <GitState
    view={found.view}
    reading={t('file.diff.reading')}
    projectId={tab.projectId}
    root={doc.root}
    onretry={() => void found.read()}
  />
{/if}
