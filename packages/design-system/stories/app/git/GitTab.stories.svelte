<script module lang="ts">
  // A project's Git tab (the app's GitTab): the head of tools, the graph with its rows, lanes and
  // refs, and in its corner the card of what runs or ran; or a file in the graph's place, or why
  // there is no graph. Over the dev mocks of the approved picture (the project atlas) and every
  // state they reach. The tab is opened in `setup`, once the mocks and the window's start are in;
  // what a story shows besides (an operation, a list open) is asked for there too.
  import { defineMeta } from '@storybook/svelte-vite';
  import GitTab from '$lib/components/git/GitTab.svelte';
  import { git } from '$lib/git';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { gitUi } from '$lib/git/ui.svelte';
  import { layout } from '$lib/stores';
  import type { TabRef } from '$lib/layout/strip';
  import { ATLAS, atlas, settled, until } from './atlas';
  import GitWindow from './GitWindow.svelte';

  /** The tab open on the atlas, and what `then` asks of its checkout once it is read. */
  const opened =
    (then: (repo: RepoState) => void | Promise<void> = () => {}) =>
    async () => {
      const repo = await atlas('tab');
      await then(repo);
      return { tab: layout.active };
    };
  /** The tab open on a project whose checkout cannot be shown: the tab says why. */
  const why = async () => {
    layout.openGit(ATLAS);
    await settled(git.ensure(ATLAS));
    return { tab: layout.active };
  };
  /** An operation of the head's sync tools started, and the moment it takes to show. */
  const running = (start: (repo: RepoState) => void) =>
    opened(async (repo) => {
      start(repo);
      await until(() => repo.running.length > 0 || repo.card !== null, 3000);
    });

  const { Story } = defineMeta({
    title: 'App/Git/GitTab',
    component: GitTab,
    render: template,
    argTypes: { visible: { control: 'boolean' } },
    args: { visible: true },
    parameters: { frame: 'bare', mocks: 'ref', setup: opened() },
  });
</script>

{#snippet template(
  args: { visible?: boolean },
  { loaded, parameters }: { loaded: Record<string, unknown>; parameters: Record<string, unknown> },
)}
  <GitWindow width={parameters.width as number | undefined}>
    <div class="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden surface-sheet" data-island>
      <GitTab tab={loaded.tab as TabRef} visible={args.visible ?? true} />
    </div>
  </GitWindow>
{/snippet}

<!-- The reference: the uncommitted changes over the commits of main and its branches. -->
<Story name="The graph" />
<Story name="At the window's least width" parameters={{ width: 900 }} />
<Story name="The history on its way" parameters={{ mocks: 'ref,git-graph-load' }} />
<Story name="The history cannot be read" parameters={{ mocks: 'ref,git-graph-failed' }} />
<Story name="Nothing to commit" parameters={{ mocks: 'ref,git-clean' }} />
<Story name="A detached HEAD" parameters={{ mocks: 'ref,git-detached' }} />
<Story name="No commit yet" parameters={{ mocks: 'ref,git-unborn' }} />
<Story name="Behind its upstream" parameters={{ mocks: 'ref,git-behind' }} />
<Story name="The branch was rewritten" parameters={{ mocks: 'ref,git-rewritten' }} />
<Story name="A submodule behind" parameters={{ mocks: 'ref,git-submodules' }} />
<Story name="A merge with conflicts" parameters={{ mocks: 'ref,git-conflict' }} />
<Story name="A rebase with conflicts" parameters={{ mocks: 'ref,git-rebase' }} />
<Story name="More lanes than room" parameters={{ mocks: 'ref,git-lanes' }} />
<Story name="Twenty thousand commits" parameters={{ mocks: 'ref,git-big' }} />
<Story name="Without a remote" parameters={{ mocks: 'ref,git-local' }} />
<Story name="Several repositories" parameters={{ mocks: 'ref,git-repos' }} />
<Story name="Fetch runs" parameters={{ mocks: 'ref,git-running', setup: running((repo) => repo.fetch()) }} />
<Story
  name="Push failed"
  parameters={{ mocks: 'ref,git-error:behind', setup: running((repo) => repo.push()) }}
/>
<Story
  name="A file in the graph's place"
  parameters={{
    setup: opened((repo) => {
      repo.open({ kind: 'unstaged', path: 'crates/runtime/src/session.rs', from: null });
      // Asked for by a click: the tab that opens keeps it.
      gitUi.aimed = repo.id;
    }),
  }}
/>
<Story name="Find filters" parameters={{ setup: opened((repo) => repo.find.searchText('merge')) }} />
<Story
  name="Find hides what it does not keep"
  parameters={{
    setup: opened((repo) => {
      repo.find.hide = true;
      repo.find.searchText('merge');
    }),
  }}
/>
<Story name="Filters open" parameters={{ setup: opened((repo) => void (gitUi.refs = repo.id)) }} />
<Story
  name="The branch menu open"
  parameters={{ setup: opened((repo) => void (gitUi.branches = repo.id)) }}
/>
<Story name="No repository" parameters={{ mocks: 'ref,git-none', setup: why }} />
<Story name="The folder is being looked through" parameters={{ mocks: 'ref,git-load', setup: why }} />
<Story name="A damaged repository" parameters={{ mocks: 'ref,git-damaged', setup: why }} />
