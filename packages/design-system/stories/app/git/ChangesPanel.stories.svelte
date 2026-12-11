<script module lang="ts">
  // The Changes window of the right column (ChangesPanel), with its head's page (RepoCrumb: the
  // checkout, and its menu) and action (ChangesActions: the ⋯ of the changes): beside a chat and
  // beside the Git tab, over the dev mocks of the approved picture and every state they reach:
  // nothing to commit, all staged, thousands of files, a merge or a rebase with conflicts, an
  // operation that runs, a checkout without a remote, a worktree, no commit yet, and why there is
  // nothing to show. The window's lists, its commit block and what runs are WorkingPane's.
  import { defineMeta } from '@storybook/svelte-vite';
  import ChangesActions from '$lib/components/git/panel/ChangesActions.svelte';
  import ChangesPanel from '$lib/components/git/panel/ChangesPanel.svelte';
  import RepoCrumb from '$lib/components/git/panel/RepoCrumb.svelte';
  import { panelContext } from '$lib/components/shell/panel';
  import { git } from '$lib/git';
  import { ATLAS, atlas, until } from './atlas';
  import Column from './Column.svelte';
  import GitWindow from './GitWindow.svelte';

  /** Beside a chat: the chat's checkout. */
  const CHAT = 'ref,open:done,tabs:git=atlas+chat';

  const { Story } = defineMeta({
    title: 'App/Git/ChangesPanel',
    component: ChangesPanel,
    render: template,
    parameters: {
      frame: 'bare',
      mocks: CHAT,
      setup: async () => {
        await atlas('panel', false);
        return { context: panelContext() };
      },
    },
  });

  /** Beside the Git tab: the tab's checkout. */
  const inGit = async () => {
    await atlas('tab', false);
    return { context: panelContext() };
  };
  /** Pull started: what runs, then how it went, said over the changes. */
  const pulling = async () => {
    const repo = await atlas('panel', false);
    repo.pull();
    await until(() => repo.running.length > 0 || repo.strip !== null, 3000);
    return { context: panelContext() };
  };
  /** Why there is nothing to show: the project's list read, no checkout of it opened. */
  const state = async () => {
    await git.ensure(ATLAS);
    return { context: panelContext() };
  };
</script>

{#snippet template(_args: Record<string, never>, { loaded }: { loaded: Record<string, unknown> })}
  {@const context = loaded.context as ReturnType<typeof panelContext>}
  <GitWindow>
    <div class="flex-1 surface-sheet" data-island></div>
    <Column title="Changes">
      {#snippet page()}<RepoCrumb {context} />{/snippet}
      {#snippet actions()}<ChangesActions {context} />{/snippet}
      <ChangesPanel {context} />
    </Column>
  </GitWindow>
{/snippet}

<!-- The reference: files not staged, staged and new, the message and Commit at its foot. -->
<Story name="Beside a chat" />
<Story name="Beside the Git tab" parameters={{ mocks: 'ref', setup: inGit }} />
<Story name="Nothing to commit" parameters={{ mocks: `${CHAT},git-clean` }} />
<Story name="Everything staged" parameters={{ mocks: `${CHAT},git-staged` }} />
<Story name="Thousands of files" parameters={{ mocks: `${CHAT},git-many` }} />
<Story name="Long names, many folders" parameters={{ mocks: `${CHAT},git-split` }} />
<Story name="A merge with conflicts" parameters={{ mocks: `${CHAT},git-conflict` }} />
<Story name="A rebase with conflicts" parameters={{ mocks: `${CHAT},git-rebase` }} />
<Story name="Pull runs" parameters={{ mocks: `${CHAT},git-running,git-behind`, setup: pulling }} />
<Story name="An operation failed" parameters={{ mocks: `${CHAT},git-error:hookFailed`, setup: pulling }} />
<Story name="No remote" parameters={{ mocks: `${CHAT},git-local` }} />
<Story name="In a worktree" parameters={{ mocks: `${CHAT},git-worktree` }} />
<Story name="No commit yet" parameters={{ mocks: `${CHAT},git-unborn` }} />
<Story name="Committing as nobody" parameters={{ mocks: `${CHAT},git-identity-none` }} />
<Story name="Slow to read" parameters={{ mocks: `${CHAT},slow` }} />
<Story name="No repository" parameters={{ mocks: `${CHAT},git-none`, setup: state }} />
<Story name="Git is not installed" parameters={{ mocks: `${CHAT},git-nogit`, setup: state }} />
