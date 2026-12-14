<script module lang="ts">
  // A Git profile in Settings (ProfileDetail): its head like a card, its picture with the pencil
  // (PicturePicker), its name with Rename and Remove, the author its commits carry with Edit author;
  // what is not written yet; its integrations (HostsCard) and signing (SigningRows). Each profile of
  // the dev mocks, one not written into two repositories, one with a host signed out.
  import { defineMeta } from '@storybook/svelte-vite';
  import ProfileDetail from '$lib/components/git-profiles/ProfileDetail.svelte';
  import type { GitProfileView } from '$lib/git-profiles/contract';
  import { profileAt } from './profiles';
  import Sheet from './Sheet.svelte';

  const { Story } = defineMeta({
    title: 'App/Git/ProfileDetail',
    component: ProfileDetail,
    render: template,
    parameters: { frame: 'bare', mocks: 'ref', setup: profileAt(0) },
  });
</script>

{#snippet template(_args: Record<string, never>, { loaded }: { loaded: Record<string, unknown> })}
  <Sheet>
    <div class="min-h-0 flex-1 overflow-y-auto px-page-x py-page-y">
      <ProfileDetail profile={loaded.profile as GitProfileView} />
    </div>
  </Sheet>
{/snippet}

<Story name="Personal" />
<Story name="Work" parameters={{ setup: profileAt(1) }} />
<Story
  name="Not written into two repositories"
  parameters={{ mocks: 'ref,git-profiles-pending', setup: profileAt(1) }}
/>
<Story name="A host signed out" parameters={{ mocks: 'ref,git-profiles-signedout' }} />
<Story name="Git is not installed" parameters={{ mocks: 'ref,git-profiles-nogit' }} />
