<script module lang="ts">
  // The files of a commit or a stash (CommitFiles): a list with their folders, or a tree of them (the
  // head's List and Tree), compact rows with no actions; a click shows the diff in the graph's place.
  // A commit's files, the same as a tree, and a merge's against its first parent.
  import { defineMeta } from '@storybook/svelte-vite';
  import CommitFiles from '$lib/components/git/CommitFiles.svelte';
  import { setFilesTree } from '$lib/git';
  import type { ChangeEntry } from '$lib/git/api';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { ATLAS, atlas, commits, mergeOf } from './atlas';
  import Sheet from './Sheet.svelte';

  const of =
    (pick: (repo: RepoState) => string | null | undefined, tree = false) =>
    async () => {
      const repo = await atlas('tab');
      setFilesTree(tree);
      const id = pick(repo) ?? '';
      const view = await repo.needCommit(id);
      return { repo, id, files: view?.files ?? [], truncated: view?.filesTruncated ?? false };
    };

  const { Story } = defineMeta({
    title: 'App/Git/CommitFiles',
    component: CommitFiles,
    render: template,
    parameters: { frame: 'bare', mocks: 'ref', setup: of((repo) => commits(repo)[0]) },
  });
</script>

{#snippet template(_args: Record<string, never>, { loaded }: { loaded: Record<string, unknown> })}
  {@const id = loaded.id as string}
  <Sheet width={392}>
    <div class="flex min-h-0 flex-1 flex-col px-1.5 py-2">
      <CommitFiles
        projectId={ATLAS}
        repo={loaded.repo as RepoState}
        files={loaded.files as ChangeEntry[]}
        truncated={loaded.truncated as boolean}
        source={(e) => ({ kind: 'commit', id, path: e.path, from: e.from ?? null })}
        commit={id}
      />
    </div>
  </Sheet>
{/snippet}

<Story name="A commit's files" />
<Story name="As a tree" parameters={{ setup: of((repo) => commits(repo)[0], true) }} />
<Story name="A merge's" parameters={{ setup: of(mergeOf) }} />
