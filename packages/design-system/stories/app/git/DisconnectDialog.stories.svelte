<script module lang="ts">
  // Disconnect a host (DisconnectDialog): what goes, as the core worked it out for the sign-in: one
  // the profile keeps on its own is signed out; the user's own, one another profile shares, and a
  // key are forgotten. Asked as the host's Disconnect asks it: of each host of the dev mocks.
  import { defineMeta } from '@storybook/svelte-vite';
  import DisconnectDialog from '$lib/components/git-profiles/DisconnectDialog.svelte';
  import { gitProfiles } from '$lib/git-profiles';
  import { until } from './atlas';
  import { profiles } from './profiles';

  const asked = (index: number) => async () => {
    const hosts = (await profiles()).flatMap((p) => p.hosts);
    const host = hosts[index] ?? hosts[0];
    if (host) void gitProfiles.askDisconnect(host);
    await until(() => gitProfiles.dialog?.kind === 'disconnect' && gitProfiles.dialog.plan !== null, 2000);
    return {};
  };

  const { Story } = defineMeta({
    title: 'App/Git/DisconnectDialog',
    component: DisconnectDialog,
    parameters: { mocks: 'ref', setup: asked(0) },
  });
</script>

<Story name="The first host" />
<Story name="Another host" parameters={{ setup: asked(1) }} />
<Story name="A third" parameters={{ setup: asked(2) }} />
