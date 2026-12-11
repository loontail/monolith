<script module lang="ts">
  // Clone into this folder (CloneDialog): the address (AddressField), the folder itself while it is
  // empty, else a new one in it called as the repository, and the Git profile its button shows
  // (IdentityPicker) until another is picked. For the atlas' folder with no repository, with and
  // without Git profiles.
  import { defineMeta } from '@storybook/svelte-vite';
  import CloneDialog from '$lib/components/git/dialogs/CloneDialog.svelte';
  import { git } from '$lib/git';
  import { ATLAS } from './atlas';
  import { profiles } from './profiles';

  const { Story } = defineMeta({
    title: 'App/Git/CloneDialog',
    component: CloneDialog,
    render: template,
    parameters: {
      mocks: 'ref,git-none',
      setup: async () => {
        await Promise.all([git.ensure(ATLAS), profiles()]);
        return {};
      },
    },
  });
</script>

{#snippet template()}
  <CloneDialog open projectId={ATLAS} onclose={() => {}} />
{/snippet}

<Story name="Into the project's folder" />
<Story name="No Git profile yet" parameters={{ mocks: 'ref,git-none,git-profiles-empty' }} />
