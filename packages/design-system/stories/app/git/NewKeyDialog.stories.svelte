<script module lang="ts">
  // New SSH key (NewKeyDialog): a name, and the key is made in the user's ~/.ssh by ssh-keygen, which
  // asks for its passphrase itself; made for a profile, its comment is the profile's e-mail. Create
  // waits for a name. For a profile, and for none.
  import { defineMeta } from '@storybook/svelte-vite';
  import NewKeyDialog from '$lib/components/git-profiles/NewKeyDialog.svelte';
  import type { GitProfileView } from '$lib/git-profiles/contract';
  import { profileAt } from './profiles';

  const { Story } = defineMeta({
    title: 'App/Git/NewKeyDialog',
    component: NewKeyDialog,
    render: template,
    parameters: { mocks: 'ref', setup: profileAt(0) },
  });
</script>

{#snippet template(
  _args: Record<string, never>,
  { loaded, parameters }: { loaded: Record<string, unknown>; parameters: Record<string, unknown> },
)}
  <NewKeyDialog
    open
    profileId={parameters.none ? null : ((loaded.profile as GitProfileView | undefined)?.id ?? null)}
    onmade={() => {}}
    onclose={() => {}}
  />
{/snippet}

<Story name="For a profile" />
<Story name="For none" parameters={{ none: true }} />
