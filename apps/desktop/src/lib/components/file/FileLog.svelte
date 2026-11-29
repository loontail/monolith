<script lang="ts">
  // A file's History: the commits that changed it (the Git area's history of a file). A pick opens
  // that commit in the Git tab, selected in the graph, with its details beside it.
  import { untrack } from 'svelte';
  import { git } from '$lib/git';
  import type { HistoryRow } from '$lib/git/api';
  import { LocatedFile } from '$lib/git/located.svelte';
  import { openCommit } from '$lib/git/open';
  import { i18n } from '$lib/i18n/index.svelte';
  import { files } from '$lib/workspace/files';
  import FileHistory from '../git/FileHistory.svelte';
  import type { FileBodyProps } from './FileTab.svelte';
  import GitState, { type GitFileState } from './GitState.svelte';

  let { tab, doc, visible }: FileBodyProps = $props();
  const t = i18n.t;

  // A tab that opened here has not read its file: its root is found as Edit and Preview find it, for
  // the header's folders, the strips and Create repository, and its changes on disk are heard.
  $effect(() => {
    if (visible && !doc.root) untrack(() => void files.place(doc));
  });

  const file = new LocatedFile(() => ({
    target: tab.target ?? null,
    projectId: tab.projectId,
    visible,
    touched: doc.touched,
  }));

  let found = $derived(file.located?.kind === 'found' ? file.located : null);
  let shown = $derived.by((): GitFileState => {
    const at = file.located;
    if (at === null) return { kind: 'reading' };
    if (at.kind === 'state') return { kind: 'folder', folder: at.folder };
    if (at.kind === 'gone') return { kind: 'gone' };
    if (at.kind === 'failed') return { kind: 'failed', message: at.error.message };
    return { kind: 'reading' };
  });

  /** The commit in the Git tab of the project that lists its checkout (as Blame opens one). */
  function open(row: HistoryRow): void {
    const project = found ? git.projectOf(found.repo.id) : null;
    if (found && project) openCommit(project, found.repo.id, row.id);
  }
</script>

{#if found}
  <div class="flex min-h-0 min-w-0 flex-1 flex-col" data-file-history={found.path}>
    <FileHistory repoId={found.repo.id} path={found.path} onpick={open} />
  </div>
{:else}
  <GitState
    state={shown}
    reading={t('git.history.reading')}
    projectId={tab.projectId}
    root={doc.root}
    onretry={() => void file.find()}
  />
{/if}
