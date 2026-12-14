<script module lang="ts">
  // An integration of a Git profile (HostRow): its logo in its colour, the account, the host and where
  // it is, or that it is signed out or could not be reached; whether its picture is the profile's.
  // Opened: how it signs in, the account, the e-mail its commits carry and the key it uses, Sign in
  // again and Disconnect; the sign-in checked as it opens (and slowly). Closed, open, off.
  import { defineMeta } from '@storybook/svelte-vite';
  import HostRow from '$lib/components/git-profiles/HostRow.svelte';
  import type { GitHostView, GitProfileView } from '$lib/git-profiles/contract';
  import { profiles } from './profiles';

  /** The first host of the first profile with one; `pick` chooses another. */
  const host =
    (pick: (hosts: readonly GitHostView[]) => GitHostView | undefined = (hosts) => hosts[0]) =>
    async () => {
      const all = await profiles();
      const profile = all.find((p) => p.hosts.length > 0) ?? all[0];
      return { profile, host: (profile && pick(profile.hosts)) ?? profile?.hosts[0] };
    };

  const { Story } = defineMeta({
    title: 'App/Git/HostRow',
    component: HostRow,
    render: template,
    args: { open: false, disabled: false },
    argTypes: { open: { control: 'boolean' }, disabled: { control: 'boolean' } },
    parameters: { mocks: 'ref', setup: host() },
  });
</script>

{#snippet template(
  args: { open: boolean; disabled: boolean },
  { loaded }: { loaded: Record<string, unknown> },
)}
  <div class="w-[640px] rounded-lg border border-line">
    <HostRow
      profile={loaded.profile as GitProfileView}
      host={loaded.host as GitHostView}
      open={args.open}
      disabled={args.disabled}
      ontoggle={() => {}}
    />
  </div>
{/snippet}

<Story name="Closed" />
<Story name="Open" args={{ open: true }} />
<Story
  name="Open, checking slowly"
  args={{ open: true }}
  parameters={{ mocks: 'ref,git-profiles-checking' }}
/>
<Story name="Off" args={{ disabled: true }} />
<Story
  name="Signed out"
  parameters={{
    mocks: 'ref,git-profiles-signedout',
    setup: host((hosts) => hosts.find((h) => h.state !== 'connected')),
  }}
/>
<Story
  name="Signed out, open"
  args={{ open: true }}
  parameters={{
    mocks: 'ref,git-profiles-signedout',
    setup: host((hosts) => hosts.find((h) => h.state !== 'connected')),
  }}
/>
