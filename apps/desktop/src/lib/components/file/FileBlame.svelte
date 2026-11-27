<script lang="ts">
  // A file's Blame (files-editor.md 2.10): the Git area's view of who wrote each line of the saved file
  // last, with the card of each commit. A double click opens Edit at the line.
  import { untrack } from 'svelte';
  import { LocatedFile } from '$lib/git/located.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { layout } from '$lib/stores';
  import { chosenEncoding } from '$lib/workspace/fileFacts';
  import { files } from '$lib/workspace/files';
  import { openFile } from '$lib/workspace/open';
  import BlameView from '../git/BlameView.svelte';
  import type { FileBodyProps } from './FileTab.svelte';
  import GitState, { type GitFileState } from './GitState.svelte';

  let { tab, doc, visible }: FileBodyProps = $props();
  const t = i18n.t;

  // A tab that opened here has not read its file: its root is found as Edit and Preview find it, for
  // the header's folder, the strips and Create repository, and its changes on disk are heard.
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

  function edit(line: number): void {
    if (tab.target)
      openFile(tab.target, null, { mode: 'edit', line, keep: !layout.active.preview, focus: 'editor' });
  }
</script>

{#if found}
  <BlameView
    repoId={found.repo.id}
    path={found.path}
    target={tab.target ?? null}
    encoding={chosenEncoding(doc.meta)}
    {visible}
    onopen={edit}
  />
{:else}
  <GitState
    state={shown}
    reading={t('file.blame.reading')}
    projectId={tab.projectId}
    root={doc.root}
    onretry={() => void file.find()}
  />
{/if}
