<script module lang="ts">
  // Connect an integration, and Sign in to {name} (ConnectHostDialog): the integration by its logo,
  // its address and how it signs in, each label over its field; then where the sign-in is, step by
  // step, as the core says: waiting for the browser or for a window of Git Credential Manager, a code
  // to type, which account, a host key to trust or one that changed, another account than asked,
  // refused. Where Monolith's own browser sign-in is offered, one large button. Each step is reached
  // as Sign in reaches it over the dev mocks.
  import { defineMeta } from '@storybook/svelte-vite';
  import ConnectHostDialog from '$lib/components/git-profiles/ConnectHostDialog.svelte';
  import { gitProfiles } from '$lib/git-profiles';
  import type { Prefill } from '$lib/git-profiles/signin.svelte';
  import { until } from './atlas';
  import { profiles } from './profiles';

  /** The dialog for a profile, `prefill` in it; `submit`: Sign in pressed, to its next step. */
  const asked =
    (prefill: Prefill = {}, submit = false) =>
    async () => {
      // A profile that has no host at that address yet: one that has is connected already.
      const all = await profiles();
      const profile = all.find((p) => !p.hosts.some((h) => h.address === prefill.address)) ?? all[0];
      if (profile) gitProfiles.connect(profile.id, prefill);
      if (submit) {
        await until(() => gitProfiles.flow.ready, 2000);
        void gitProfiles.flow.submit();
        await until(() => gitProfiles.flow.step.kind !== 'form' || gitProfiles.flow.failure !== null, 3000);
      }
      return {};
    };
  /** Sign in again to the first host of a profile. */
  const again = async () => {
    const host = (await profiles()).flatMap((p) => p.hosts)[0];
    if (host) gitProfiles.againHost(host);
    return {};
  };
  const GITHUB: Prefill = { kind: 'github', address: 'github.com' };
  const SERVER: Prefill = { kind: 'gitlab', address: 'gitlab.example.com' };

  const { Story } = defineMeta({
    title: 'App/Git/ConnectHostDialog',
    component: ConnectHostDialog,
    parameters: { mocks: 'ref', setup: asked() },
  });
</script>

<Story name="Connect an integration" />
<Story name="GitHub" parameters={{ setup: asked(GITHUB) }} />
<Story name="GitHub, Monolith's own sign-in" parameters={{ mocks: 'ref,git-oauth', setup: asked(GITHUB) }} />
<Story name="GitLab on a server of its own" parameters={{ setup: asked(SERVER) }} />
<Story name="Sign in again" parameters={{ setup: again }} />
<Story
  name="Waits for the browser"
  parameters={{ mocks: 'ref,git-host-browser', setup: asked(GITHUB, true) }}
/>
<Story name="Waits for a window" parameters={{ mocks: 'ref,git-host-window', setup: asked(GITHUB, true) }} />
<Story name="A code to type" parameters={{ mocks: 'ref,git-host-code', setup: asked(GITHUB, true) }} />
<Story name="Which account" parameters={{ mocks: 'ref,git-host-account', setup: asked(GITHUB, true) }} />
<Story
  name="A host key to trust"
  parameters={{ mocks: 'ref,git-host-hostkey', setup: asked(SERVER, true) }}
/>
<Story
  name="The host key changed"
  parameters={{ mocks: 'ref,git-host-changed', setup: asked(SERVER, true) }}
/>
<Story name="Another account" parameters={{ mocks: 'ref,git-host-other', setup: asked(GITHUB, true) }} />
<Story name="Refused" parameters={{ mocks: 'ref,git-host-failed', setup: asked(GITHUB, true) }} />
