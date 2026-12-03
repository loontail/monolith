<script lang="ts">
  // A file's Diff, opened by a row of the Git area or of a chat's changes: the Git area's diff of the
  // file, against the last commit unless the row asked for its side, unified or split as the header
  // says; a file in conflict shows the merge tool (its pill reads Merge), and what is picked and typed
  // there waits in a draft of the tab's project until it is saved. Lines are picked on their
  // numbers and staged, unstaged or discarded from the bar over them; a double click or Enter opens
  // Edit at the line.
  import { untrack } from 'svelte';
  import { LoadingState } from '$lib/components/ui';
  import { git } from '$lib/git';
  import type { DiffWhat } from '$lib/git/api';
  import { LocatedFile } from '$lib/git/located.svelte';
  import { tabDiff } from '$lib/git/open';
  import { gitUi } from '$lib/git/ui.svelte';
  import { files } from '$lib/workspace/files';
  import { openFile } from '$lib/workspace/open';
  import DiffView from '../git/DiffView.svelte';
  import type { FileBodyProps } from './FileTab.svelte';
  import GitState, { type GitFileState } from './GitState.svelte';
  import { keepsLine } from './pane';

  let { tab, doc, visible }: FileBodyProps = $props();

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
  let asked = $derived(git.diffSource(tab.id));
  /** Git lists the file as one in conflict. */
  let conflicted = $derived(found?.repo.groups.conflicts.some((e) => e.path === found?.path) ?? false);

  // The chip reads Merge while the file is in conflict; Diff again once it is resolved.
  $effect(() => {
    if (!found || found.repo.detail === null) return;
    if (conflicted && asked.kind !== 'conflict') git.setDiffSource(tab.id, { kind: 'conflict', from: null });
    else if (!conflicted && asked.kind === 'conflict') git.setDiffSource(tab.id, null);
  });

  let shown = $derived.by((): GitFileState => {
    const at = file.located;
    if (at === null) return { kind: 'reading' };
    if (at.kind === 'state') return { kind: 'folder', folder: at.folder };
    if (at.kind === 'gone') return { kind: 'gone' };
    if (at.kind === 'failed') return { kind: 'failed', message: at.error.message };
    return { kind: 'reading' };
  });

  function edit(line: number): void {
    if (tab.target) openFile(tab.target, null, { mode: 'edit', line, focus: 'editor' });
  }

  const mergeTool = () => import('../git/merge/MergeTool.svelte');

  /** Px under which two sides beside each other do not fit: the diff is unified (the header says). */
  const NARROW = 480;
  let width = $state(0);
  let wide = $derived(width >= NARROW);
  /** What was read: only text stands in two sides. */
  let what = $state<DiffWhat | null>(null);
  let layout = $derived<'split' | 'unified'>(wide && gitUi.split ? 'split' : 'unified');
  /** The two sides beside each other: their split meets the line of the file's head. */
  let sides = $derived(layout === 'split' && what === 'text');
</script>

{#if found && (conflicted || asked.kind === 'conflict')}
  {#await mergeTool()}
    <LoadingState scale="page" />
  {:then { default: MergeTool }}
    <MergeTool
      repoId={found.repo.id}
      path={found.path}
      project={tab.projectId}
      {visible}
      onresolved={() => git.setDiffSource(tab.id, null)}
    />
  {/await}
{:else if found}
  <div
    class="flex min-h-0 min-w-0 flex-1 flex-col"
    bind:clientWidth={width}
    {@attach sides ? keepsLine : null}
  >
    <DiffView
      repoId={found.repo.id}
      source={tabDiff(found.path, asked)}
      {layout}
      bind:what
      tools="bar"
      {visible}
      target={tab.target ?? null}
      onopen={edit}
      onsource={(next) =>
        git.setDiffSource(tab.id, {
          kind: 'unstaged',
          from: next.kind === 'unstaged' ? (next.from ?? null) : null,
        })}
    />
  </div>
{:else}
  <GitState state={shown} projectId={tab.projectId} root={doc.root} onretry={() => void file.find()} />
{/if}
