<script lang="ts">
  // A file's History: the commits that changed it (the Git area's history of a file). A pick shows
  // what that commit changed in the file, under a bar with the way back to the list, the commit's
  // subject and Unified or Split; the list stays meanwhile, with its pages and its place.
  import { untrack } from 'svelte';
  import { IconButton, Segmented } from '$lib/components/ui';
  import { ArrowLeft } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { setSplit } from '$lib/git';
  import type { HistoryRow } from '$lib/git/api';
  import { LocatedFile } from '$lib/git/located.svelte';
  import { gitUi } from '$lib/git/ui.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { layout } from '$lib/stores';
  import { files } from '$lib/workspace/files';
  import { openFile } from '$lib/workspace/open';
  import DiffView from '../git/DiffView.svelte';
  import FileHistory from '../git/FileHistory.svelte';
  import type { FileBodyProps } from './FileTab.svelte';
  import GitState, { type GitFileState } from './GitState.svelte';

  let { tab, doc, visible }: FileBodyProps = $props();
  const t = i18n.t;

  /** Px under which two sides beside each other do not fit: the diff is unified. */
  const NARROW = 480;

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

  /** The commit whose diff of the file shows. */
  let picked = $state.raw<{ row: HistoryRow; from: string | null } | null>(null);
  /** The row the list shows as selected when it comes back. */
  let last = $state<string | null>(null);
  $effect(() => {
    void found?.path;
    picked = null;
    last = null;
  });

  let width = $state(0);
  let wide = $derived(width >= NARROW);

  function edit(line: number): void {
    if (tab.target)
      openFile(tab.target, null, { mode: 'edit', line, keep: !layout.active.preview, focus: 'editor' });
  }
</script>

{#if found}
  <div class="flex min-h-0 min-w-0 flex-1 flex-col" bind:clientWidth={width} data-file-history={found.path}>
    <FileHistory
      repoId={found.repo.id}
      path={found.path}
      hidden={picked !== null}
      selected={last}
      onpick={(row, from) => {
        picked = { row, from };
        last = row.id;
      }}
    />
    {#if picked}
      {@const commit = picked}
      <div class="flex h-10 shrink-0 items-center gap-2 border-b border-line pr-[18px] pl-2.5">
        <IconButton
          label={t('file.history.back')}
          keys={['Esc']}
          icon={ArrowLeft}
          iconSize={16}
          onclick={() => (picked = null)}
          data-file-history-back
        />
        <span class="min-w-0 flex-1 truncate">{visibleText(commit.row.subject)}</span>
        <span class="shrink-0 mono text-label text-muted">{commit.row.id.slice(0, 7)}</span>
        {#if wide}
          <Segmented
            size="sm"
            label={t('git.diff.layout')}
            value={gitUi.split ? 'split' : 'unified'}
            items={[
              { value: 'unified', label: t('git.diff.unified') },
              { value: 'split', label: t('git.diff.split') },
            ]}
            onchange={(value) => setSplit(value === 'split')}
          />
        {/if}
      </div>
      <!-- svelte-ignore a11y_no_static_element_interactions (Esc goes back to the list) -->
      <div
        class="flex min-h-0 min-w-0 flex-1 flex-col"
        onkeydown={(e) => {
          if (e.key === 'Escape' && !e.defaultPrevented) {
            e.preventDefault();
            picked = null;
          }
        }}
      >
        <DiffView
          repoId={found.repo.id}
          source={{ kind: 'commit', id: commit.row.id, path: commit.row.path, from: commit.from }}
          layout={wide && gitUi.split ? 'split' : 'unified'}
          tools="strip"
          {visible}
          target={tab.target ?? null}
          onopen={edit}
        />
      </div>
    {/if}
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
