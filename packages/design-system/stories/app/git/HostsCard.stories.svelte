<script module lang="ts">
  // The card "Integrations" of a Git profile (HostsCard): a row per host (HostRow), one open at a
  // time, and the row that connects another. A profile with hosts, one with a host signed out and
  // another that could not be reached, and one with none.
  import { defineMeta } from '@storybook/svelte-vite';
  import HostsCard from '$lib/components/git-profiles/HostsCard.svelte';
  import type { GitProfileView } from '$lib/git-profiles/contract';
  import { profiles } from './profiles';

  /** The first profile with `n` hosts at least, or the first. */
  const withHosts = (least: number) => async () => {
    const all = await profiles();
    return { profile: all.find((p) => p.hosts.length >= least) ?? all[0] };
  };
  const without = async () => {
    const all = await profiles();
    return { profile: all.find((p) => p.hosts.length === 0) ?? all[0] };
  };

  const { Story } = defineMeta({
    title: 'App/Git/HostsCard',
    component: HostsCard,
    render: template,
    parameters: { mocks: 'ref', setup: withHosts(1) },
  });
</script>

{#snippet template(_args: Record<string, never>, { loaded }: { loaded: Record<string, unknown> })}
  <div class="w-[640px]"><HostsCard profile={loaded.profile as GitProfileView} /></div>
{/snippet}

<Story name="Its hosts" />
<Story name="Several" parameters={{ setup: withHosts(2) }} />
<Story name="Signed out, unreachable" parameters={{ mocks: 'ref,git-profiles-signedout' }} />
<Story name="None" parameters={{ setup: without }} />
