<script module lang="ts">
  // The head of the Git tab's graph (GitToolbar): the repository first where the project has several
  // (RepoButton), the sync tools (Fetch, Pull, Push), Branch and the rest, Undo and Redo, and Filters
  // and Find at its end. Its tools as each state has them: nothing to sync, commits to bring or to
  // send, no remote (Publish), something to undo, an operation that runs; narrow; Find open, the head
  // its row (FindBar); and with no checkout to show, the picker of the project's repositories alone.
  import { defineMeta } from '@storybook/svelte-vite';
  import GitToolbar from '$lib/components/git/GitToolbar.svelte';
  import { git } from '$lib/git';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { layout } from '$lib/stores';
  import { ATLAS, atlas, until } from './atlas';
  import Sheet from './Sheet.svelte';

  const read =
    (then: (repo: RepoState) => void = () => {}) =>
    async () => {
      const repo = await atlas('tab', false);
      then(repo);
      if (repo.running.length === 0) await until(() => repo.running.length > 0, 600);
      return { repo };
    };
  /** The project's repositories listed, none of them read: the head is the picker alone. */
  const listed = async () => {
    layout.openGit(ATLAS);
    await git.ensure(ATLAS);
    return {};
  };

  const { Story } = defineMeta({
    title: 'App/Git/GitToolbar',
    component: GitToolbar,
    render: template,
    parameters: { frame: 'bare', mocks: 'ref', setup: read() },
  });
</script>

{#snippet template(
  _args: Record<string, never>,
  { loaded, parameters }: { loaded: Record<string, unknown>; parameters: Record<string, unknown> },
)}
  <Sheet width={parameters.width as number | undefined}>
    <GitToolbar projectId={ATLAS} repo={(loaded.repo as RepoState | undefined) ?? null} />
  </Sheet>
{/snippet}

<Story name="Something to push" />
<Story name="Nothing to sync" parameters={{ mocks: 'ref,git-clean' }} />
<Story name="Commits to bring" parameters={{ mocks: 'ref,git-behind' }} />
<Story name="No remote: Publish" parameters={{ mocks: 'ref,git-local' }} />
<Story name="Something to undo" parameters={{ mocks: 'ref,git-undo' }} />
<Story name="Several repositories" parameters={{ mocks: 'ref,git-repos' }} />
<Story name="In a worktree" parameters={{ mocks: 'ref,git-worktree' }} />
<Story name="A detached HEAD" parameters={{ mocks: 'ref,git-detached' }} />
<Story name="Fetch runs" parameters={{ mocks: 'ref,git-running', setup: read((repo) => repo.fetch()) }} />
<Story name="Narrow" parameters={{ width: 480 }} />
<Story name="Find open" parameters={{ setup: read((repo) => repo.find.open(false)) }} />
<Story name="No checkout" parameters={{ mocks: 'ref,git-repos', setup: listed }} />
