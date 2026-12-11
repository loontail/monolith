<script module lang="ts">
  // Settings › Git profiles (GitProfilesPage): the profiles in the order they were made, the chosen
  // one's detail (ProfileDetail), New profile. Every state of the dev mocks: the reference, none
  // yet, the user's own identity being read, slow, failed, Git missing, twenty (no more can be made),
  // a host signed out, a profile not written into two repositories.
  import { defineMeta } from '@storybook/svelte-vite';
  import GitProfilesPage from '$lib/components/git-profiles/GitProfilesPage.svelte';
  import { settled } from './atlas';
  import { profiles } from './profiles';
  import Sheet from './Sheet.svelte';

  const { Story } = defineMeta({
    title: 'App/Git/GitProfilesPage',
    component: GitProfilesPage,
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'ref',
      setup: async () => {
        await settled(profiles(), 1500);
        return {};
      },
    },
  });
</script>

{#snippet template()}
  <Sheet>
    <div class="min-h-0 flex-1 overflow-y-auto px-page-x py-page-y"><GitProfilesPage /></div>
  </Sheet>
{/snippet}

<Story name="The profiles" />
<Story name="None yet" parameters={{ mocks: 'ref,git-profiles-empty' }} />
<Story name="Your own identity being read" parameters={{ mocks: 'ref,git-profiles-import' }} />
<Story name="Slow to read" parameters={{ mocks: 'ref,git-profiles-slow' }} />
<Story name="Cannot be read" parameters={{ mocks: 'ref,git-profiles-failed' }} />
<Story name="Git is not installed" parameters={{ mocks: 'ref,git-profiles-nogit' }} />
<Story name="Twenty: no more" parameters={{ mocks: 'ref,git-profiles-full' }} />
<Story name="A host signed out" parameters={{ mocks: 'ref,git-profiles-signedout' }} />
<Story name="Not written into two repositories" parameters={{ mocks: 'ref,git-profiles-pending' }} />
<Story name="No key on this computer" parameters={{ mocks: 'ref,git-keys-none' }} />
