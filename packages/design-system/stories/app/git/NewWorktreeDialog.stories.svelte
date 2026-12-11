<script module lang="ts">
  // New worktree (NewWorktreeDialog): one line on what a worktree is, its branch, new or existing,
  // the base a new one starts from and the folder it gets; from Git, a new chat in it. Create waits
  // for the project's trust. Asked as Git asks it: from HEAD, and from a branch.
  import { defineMeta } from '@storybook/svelte-vite';
  import NewWorktreeDialog from '$lib/components/git/worktrees/NewWorktreeDialog.svelte';
  import { git } from '$lib/git';
  import { worktrees } from '$lib/stores';
  import { ATLAS, atlas, until } from './atlas';

  const asked = (start?: string) => async () => {
    const repo = await atlas('tab', false);
    git.newWorktree({ projectId: ATLAS, repoId: repo.id, start, oncreated: () => {} });
    await until(() => worktrees.create !== null && worktrees.create.plan !== null, 3000);
    return {};
  };

  const { Story } = defineMeta({
    title: 'App/Git/NewWorktreeDialog',
    component: NewWorktreeDialog,
    parameters: { mocks: 'ref', setup: asked() },
  });
</script>

<Story name="From HEAD" />
<Story name="From a branch" parameters={{ setup: asked('task/usage-ring') }} />
