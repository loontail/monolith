<script module lang="ts">
  // A Git failure where it happened (LiveFailure): a popup at the pill or the node it failed on, or at
  // the head's Fetch, with what failed and why, what can be done about it (the card's button and the
  // output: FailureActs) and × in its corner; the pill keeps a red rim. In the Git tab, the head over
  // the graph: Fetch that needs a sign-in, a push that is behind, a pull whose host key changed, a
  // repository that is not found, anything else; and one put away by a press elsewhere, its rim alone.
  import { defineMeta } from '@storybook/svelte-vite';
  import GitToolbar from '$lib/components/git/GitToolbar.svelte';
  import GraphView from '$lib/components/git/GraphView.svelte';
  import LiveFailure from '$lib/components/git/LiveFailure.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { ATLAS, atlas, until } from './atlas';
  import Sheet from './Sheet.svelte';

  /** The atlas read, `run` started on it, and its failure in. */
  const failing =
    (run: (repo: RepoState) => void, away = false) =>
    async () => {
      const repo = await atlas('tab');
      run(repo);
      await until(() => repo.failure !== null, 4000);
      if (away && repo.failure) repo.live.folded = repo.failure.failure;
      return { repo };
    };

  const { Story } = defineMeta({
    title: 'App/Git/LiveFailure',
    component: LiveFailure,
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'ref,git-error:authNeeded',
      setup: failing((repo) => repo.fetch()),
    },
  });
</script>

{#snippet template(
  _args: Record<string, never>,
  { loaded, parameters }: { loaded: Record<string, unknown>; parameters: Record<string, unknown> },
)}
  {@const repo = loaded.repo as RepoState}
  <Sheet width={parameters.width as number | undefined}>
    <GitToolbar projectId={ATLAS} {repo} />
    <GraphView projectId={ATLAS} {repo} visible />
  </Sheet>
{/snippet}

<Story name="Fetch needs a sign-in" />
<Story
  name="A push that is behind"
  parameters={{ mocks: 'ref,git-error:behind', setup: failing((repo) => repo.push()) }}
/>
<Story
  name="A pull whose host key changed"
  parameters={{ mocks: 'ref,git-error:hostKeyChanged', setup: failing((repo) => repo.pull()) }}
/>
<Story
  name="A repository not found"
  parameters={{ mocks: 'ref,git-error:repoNotFound', setup: failing((repo) => repo.fetch()) }}
/>
<Story
  name="Anything else"
  parameters={{ mocks: 'ref,git-error:failed', setup: failing((repo) => repo.push()) }}
/>
<Story
  name="Put away: the rim alone"
  parameters={{ mocks: 'ref,git-error:behind', setup: failing((repo) => repo.push(), true) }}
/>
<Story
  name="Narrow"
  parameters={{ mocks: 'ref,git-error:behind', width: 520, setup: failing((repo) => repo.push()) }}
/>
