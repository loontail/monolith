<script lang="ts">
  // A file's uncommitted changes (files-editor.md 2.9), drawn by the Git view's diff until FE-3 mounts
  // the Git area's `DiffView`: of the repository the file lies in, the deepest one. Edits that are not
  // on disk are not in it.
  import { untrack } from 'svelte';
  import { EmptyState, ErrorState, LoadingState } from '$lib/components/ui';
  import { git } from '$lib/git';
  import type { DiffSource } from '$lib/git/api';
  import { i18n } from '$lib/i18n/index.svelte';
  import { files } from '$lib/workspace/files';
  import GitDiff from '../git/GitDiff.svelte';
  import RefusedFolder from '../workspace/RefusedFolder.svelte';
  import type { FileBodyProps } from './FileTab.svelte';

  let { tab, doc, visible }: FileBodyProps = $props();
  const t = i18n.t;

  let projectId = $derived(tab.projectId ?? '');
  $effect(() => {
    if (!visible || !projectId) return;
    void git.ensure(projectId);
    return git.attach(projectId);
  });
  $effect(() => {
    if (visible) untrack(() => void files.place(doc));
  });

  let found = $derived(git.state(projectId));
  let list = $derived(found?.list ?? null);
  /** With `/`, as git spells paths. */
  const spelled = (path: string) => path.replaceAll('\\', '/').replace(/\/+$/u, '');
  let path = $derived(spelled(doc.path));
  let repo = $derived.by(() => {
    const inside = (list?.repos ?? []).filter((r) =>
      path.toLowerCase().startsWith(`${spelled(r.path).toLowerCase()}/`),
    );
    return inside.sort((a, b) => b.path.length - a.path.length)[0] ?? null;
  });
  let relative = $derived(repo ? path.slice(spelled(repo.path).length + 1) : '');

  let source = $derived.by((): DiffSource | null => {
    const key = relative.toLowerCase();
    const changed = repo?.status?.files ?? [];
    const file = changed.find((f) => f.path.toLowerCase() === key);
    // A new folder is one entry.
    const inNew = changed.some(
      (f) => f.code === '??' && f.path.endsWith('/') && key.startsWith(f.path.toLowerCase()),
    );
    if (inNew || file?.code === '??') return { kind: 'untracked', path: relative };
    if (!file) return null;
    const kind = file.code[1] === '.' ? 'staged' : 'unstaged';
    return { kind, path: file.path, from: file.from };
  });
  let again = $derived([{ label: t('file.do.retry'), onclick: () => void git.refresh(projectId) }]);
</script>

<div class="flex min-h-0 flex-1 flex-col" data-file-diff={source?.kind}>
  {#if found?.error}
    <ErrorState scale="page" text={t('file.diff.failed')} details={found.error.message} actions={again} />
  {:else if list?.refused}
    <div class="p-4"><RefusedFolder reason={list.refused} /></div>
  {:else if !list && projectId}
    <LoadingState scale="page" text={t('file.diff.reading')} />
  {:else if !repo}
    <EmptyState scale="page" text={t('file.diff.none')} />
  {:else if !source}
    <EmptyState scale="page" text={t('file.diff.clean')} />
  {:else}
    {#key doc.touched}
      <GitDiff repoId={repo.id} {source} title={relative} />
    {/key}
  {/if}
</div>
