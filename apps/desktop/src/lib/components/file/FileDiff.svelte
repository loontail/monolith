<script lang="ts">
  // A file's Diff (files-editor.md 2.9): the Git area's diff of the file, against the last commit unless a
  // row of the Changes panel asked for its side; a file in conflict shows the conflict view (its chip reads
  // Merge), and what is typed there waits in a draft of the tab's project until it is marked resolved.
  // Lines are picked on their numbers and staged, unstaged or discarded from the bar over them; a double
  // click or Enter opens Edit at the line.
  import { untrack } from 'svelte';
  import { LoadingState } from '$lib/components/ui';
  import type { DiffSource } from '$lib/git/api';
  import { git } from '$lib/git';
  import { LocatedFile } from '$lib/git/located.svelte';
  import type { TabSource } from '$lib/git/projects.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { layout } from '$lib/stores';
  import { files } from '$lib/workspace/files';
  import { openFile } from '$lib/workspace/open';
  import DiffView from '../git/DiffView.svelte';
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
  let asked = $derived(git.diffSource(tab.id));
  /** Git lists the file as one in conflict. */
  let conflicted = $derived(found?.repo.groups.conflicts.some((e) => e.path === found?.path) ?? false);

  // The chip reads Merge while the file is in conflict; Diff again once it is resolved.
  $effect(() => {
    if (!found || found.repo.detail === null) return;
    if (conflicted && asked.kind !== 'conflict') git.setDiffSource(tab.id, { kind: 'conflict', from: null });
    else if (!conflicted && asked.kind === 'conflict') git.setDiffSource(tab.id, null);
  });

  function sourceOf(path: string, shown: TabSource): DiffSource {
    switch (shown.kind) {
      case 'unstaged':
        return { kind: 'unstaged', path, from: shown.from };
      case 'staged':
        return { kind: 'staged', path, from: shown.from };
      case 'untracked':
        return { kind: 'untracked', path };
      default:
        return { kind: 'work', path, from: null };
    }
  }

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

  const conflictView = () => import('../git/ConflictView.svelte');
</script>

{#if found && (conflicted || asked.kind === 'conflict')}
  {#await conflictView()}
    <LoadingState scale="page" text={t('file.diff.reading')} />
  {:then { default: ConflictView }}
    <ConflictView
      repoId={found.repo.id}
      path={found.path}
      project={tab.projectId}
      {visible}
      onresolved={() => git.setDiffSource(tab.id, null)}
    />
  {/await}
{:else if found}
  <DiffView
    repoId={found.repo.id}
    source={sourceOf(found.path, asked)}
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
{:else}
  <GitState
    state={shown}
    reading={t('file.diff.reading')}
    projectId={tab.projectId}
    root={doc.root}
    onretry={() => void file.find()}
  />
{/if}
