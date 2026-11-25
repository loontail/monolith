<script lang="ts">
  // A file against the last commit (files-editor.md 2.9), as it is on disk: what was added and removed,
  // unified, between a few lines that stayed. Until FE-3 mounts the Git area's `DiffView`, which has
  // the line actions. Double click on a line opens it in Edit.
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

  function ondblclick(event: MouseEvent & { currentTarget: HTMLElement }): void {
    const row = event.target instanceof Element ? event.target.closest('[data-diff]') : null;
    const all = [...event.currentTarget.querySelectorAll('[data-diff]')];
    const line = row ? lineAt(rows, all.indexOf(row)) : null;
    if (line !== null && tab.target)
      openFile(tab.target, null, { mode: 'edit', line, keep: !layout.active.preview, focus: 'editor' });
  }
</script>

{#if instead !== null}
  <EmptyState scale="page" text={instead} />
{:else if diff}
  <!-- svelte-ignore a11y_no_static_element_interactions (a shortcut of the pointer: Edit is a chip) -->
  <div class="min-h-0 flex-1 overflow-y-auto py-2.5" {ondblclick} data-file-diff={rows.length}>
    <DiffRows {rows} label={t('file.mode.diff')} cap={CAP} data-measure="diff" />
    {#if diff.truncated}
      <p class="px-[18px] py-2 text-label text-muted">{t('file.diff.truncated')}</p>
    {/if}
  </div>
{:else}
  <GitState view={found.view} reading={t('file.diff.reading')} onretry={() => void found.read()} />
{/if}
