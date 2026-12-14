<script module lang="ts">
  // New Git profile (NewProfileDialog): a name, and the author its commits carry, each label over its
  // field, prefilled with the first profile's, or the repository's own where the commit menu asked.
  // Mounted once over the window; opened as Settings and the commit button open it.
  import { defineMeta } from '@storybook/svelte-vite';
  import NewProfileDialog from '$lib/components/git-profiles/NewProfileDialog.svelte';
  import { gitProfiles } from '$lib/git-profiles';
  import { profiles } from './profiles';

  const asked = (from?: { name: string; email: string }) => async () => {
    await profiles();
    gitProfiles.openNew(from);
    return {};
  };

  const { Story } = defineMeta({
    title: 'App/Git/NewProfileDialog',
    component: NewProfileDialog,
    parameters: { mocks: 'ref', setup: asked() },
  });
</script>

<Story name="From the first profile" />
<Story
  name="From the repository's own"
  parameters={{ setup: asked({ name: 'Sam', email: 'sam@example.org' }) }}
/>
<Story name="The first profile" parameters={{ mocks: 'ref,git-profiles-empty' }} />
