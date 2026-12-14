<script module lang="ts">
  // Remove a Git profile (RemoveProfileDialog): the repositories that go back to their own Git
  // settings, and for a profile with sign-ins of its own whether they go too. Asked as Remove…
  // asks it: of each profile of the dev mocks.
  import { defineMeta } from '@storybook/svelte-vite';
  import RemoveProfileDialog from '$lib/components/git-profiles/RemoveProfileDialog.svelte';
  import { gitProfiles } from '$lib/git-profiles';
  import { until } from './atlas';
  import { profiles } from './profiles';

  const asked = (index: number) => async () => {
    const all = await profiles();
    const id = (all[index] ?? all[0])?.id;
    if (id) void gitProfiles.askRemove(id);
    await until(() => gitProfiles.dialog?.kind === 'remove' && gitProfiles.dialog.plan !== null, 2000);
    return {};
  };

  const { Story } = defineMeta({
    title: 'App/Git/RemoveProfileDialog',
    component: RemoveProfileDialog,
    parameters: { mocks: 'ref', setup: asked(1) },
  });
</script>

<Story name="Work, with its repositories" />
<Story name="Personal" parameters={{ setup: asked(0) }} />
