<script module lang="ts">
  // Remove a worktree (RemoveWorktreeDialog): its folder and branch, and the checks the core ran
  // (changes, chats in it, a lock), the ones that could not run to be ticked. Asked as a worktree's
  // Remove… asks it, of each worktree of the atlas.
  import { defineMeta } from '@storybook/svelte-vite';
  import RemoveWorktreeDialog from '$lib/components/git/worktrees/RemoveWorktreeDialog.svelte';
  import { git } from '$lib/git';
  import { worktrees } from '$lib/stores';
  import { atlas, until } from './atlas';

  const asked = (name: string) => async () => {
    const repo = await atlas('tab', false);
    const listed = repo.refs?.worktrees.filter((w) => !w.main) ?? [];
    const one = listed.find((w) => w.path.endsWith(name)) ?? listed[0];
    if (one) git.removeWorktree({ repoId: repo.id, path: one.path });
    await until(() => worktrees.removal !== null && worktrees.removal.check !== null, 3000);
    return {};
  };

  const { Story } = defineMeta({
    title: 'App/Git/RemoveWorktreeDialog',
    component: RemoveWorktreeDialog,
    parameters: { mocks: 'ref', setup: asked('portability') },
  });
</script>

<Story name="portability" />
<Story name="git-hunks" parameters={{ setup: asked('git-hunks') }} />
<Story
  name="Its folder is gone"
  parameters={{ mocks: 'ref,git-worktree-gone', setup: asked('portability') }}
/>
