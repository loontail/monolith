<script module lang="ts">
  // A repository's Git profile in Settings › Projects (ProfileSelect): the select button with the
  // profile's ring, and the compact menu (ProfileMenu) with Git's own settings last. A profile's, Git's
  // own, one changed outside Monolith, a repository Git cannot read (off); the menu opened as the
  // keys open it.
  import { defineMeta } from '@storybook/svelte-vite';
  import ProfileSelect from '$lib/components/git-profiles/ProfileSelect.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { atlas, opens } from './atlas';
  import { profiles } from './profiles';

  const TRIGGER = '[data-profile-select]';

  const { Story } = defineMeta({
    title: 'App/Git/ProfileSelect',
    component: ProfileSelect,
    render: template,
    args: { disabled: false },
    argTypes: { disabled: { control: 'boolean' } },
    parameters: {
      mocks: 'ref',
      setup: async () => {
        await profiles();
        return { repo: await atlas('panel', false) };
      },
    },
  });
</script>

{#snippet template(args: { disabled: boolean }, { loaded }: { loaded: Record<string, unknown> })}
  <div class="h-[380px]">
    <ProfileSelect repo={loaded.repo as RepoState} name="atlas" disabled={args.disabled} />
  </div>
{/snippet}

<Story name="A profile's" />
<Story name="Its menu" play={opens(TRIGGER)} />
<Story name="As Git says" parameters={{ mocks: 'ref,git-identity-own' }} />
<Story name="Changed outside Monolith" parameters={{ mocks: 'ref,git-identity-drift' }} />
<Story name="Git cannot read it" args={{ disabled: true }} />
