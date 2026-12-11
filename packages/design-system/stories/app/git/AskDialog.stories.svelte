<script module lang="ts">
  // What the core asks before an operation goes on (AskDialog): each need the dev mocks put in the
  // way of Fetch (`git-need:<kind>`): programs that hold the files, force push, where to push, a
  // host to push to, which remote (ChooseRemote), an unmerged branch, discarding, deleting a remote
  // branch, a merge's parent, conflict markers left; and Pull's files it would overwrite (FewFiles,
  // NameList). Each asked as the operation asks it.
  import { defineMeta } from '@storybook/svelte-vite';
  import AskDialog from '$lib/components/git/dialogs/AskDialog.svelte';
  import { gitOps } from '$lib/git';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { atlas, until } from './atlas';

  const asked =
    (start: (repo: RepoState) => void = (repo) => repo.fetch()) =>
    async () => {
      const repo = await atlas('tab', false);
      start(repo);
      await until(() => gitOps.ask !== null, 4000);
      return {};
    };

  const { Story } = defineMeta({
    title: 'App/Git/AskDialog',
    component: AskDialog,
    render: template,
    parameters: {
      mocks: 'ref,git-need:programs',
      setup: asked(),
      covers: ['$lib/components/git/dialogs/FewFiles.svelte', '$lib/components/git/dialogs/NameList.svelte'],
    },
  });
</script>

{#snippet template()}
  {#if gitOps.ask}<AskDialog ask={gitOps.ask} open />{/if}
{/snippet}

<Story name="Programs hold the files" />
<Story name="Force push" parameters={{ mocks: 'ref,git-need:forcePush' }} />
<Story name="Where to push" parameters={{ mocks: 'ref,git-need:pushTarget' }} />
<Story name="A host to push to" parameters={{ mocks: 'ref,git-need:pushHost' }} />
<Story name="Which remote" parameters={{ mocks: 'ref,git-need:chooseRemote' }} />
<Story name="An unmerged branch" parameters={{ mocks: 'ref,git-need:unmerged' }} />
<Story name="Discard" parameters={{ mocks: 'ref,git-need:discard' }} />
<Story name="Delete a remote branch" parameters={{ mocks: 'ref,git-need:remoteDelete' }} />
<Story name="A merge's parent" parameters={{ mocks: 'ref,git-need:mergeParent' }} />
<Story name="Conflict markers left" parameters={{ mocks: 'ref,git-need:markers' }} />
<Story name="Files Pull would overwrite" parameters={{ mocks: 'ref,git-need:overwritten' }} />
<Story
  name="One file Pull would overwrite"
  parameters={{ mocks: 'ref,git-need:overwrittenOne', setup: asked((repo) => repo.pull()) }}
/>
