<script module lang="ts">
  // The rows of the card "Signing" (SigningRows): Sign commits with the key that signs, its menu and
  // its switch; with an SSH key that signs, Verified on hosts, Copy public key and each integration's
  // page of the account's keys; without a key on this computer, one line with New SSH key. On, off,
  // no key, a key that cannot sign, and off while the page waits.
  import { defineMeta } from '@storybook/svelte-vite';
  import SigningRows from '$lib/components/git-profiles/SigningRows.svelte';
  import type { GitProfileView } from '$lib/git-profiles/contract';
  import { profiles } from './profiles';

  const signing = (on: boolean) => async () => {
    const all = await profiles();
    return { profile: all.find((p) => p.signing.on === on) ?? all[0] };
  };

  const { Story } = defineMeta({
    title: 'App/Git/SigningRows',
    component: SigningRows,
    render: template,
    args: { disabled: false },
    argTypes: { disabled: { control: 'boolean' } },
    parameters: { mocks: 'ref', setup: signing(true) },
  });
</script>

{#snippet template(args: { disabled: boolean }, { loaded }: { loaded: Record<string, unknown> })}
  <div class="w-[640px] rounded-lg border border-line">
    <SigningRows profile={loaded.profile as GitProfileView} disabled={args.disabled} />
  </div>
{/snippet}

<Story name="Signs" />
<Story name="Does not sign" parameters={{ setup: signing(false) }} />
<Story name="No key on this computer" parameters={{ mocks: 'ref,git-keys-none', setup: signing(false) }} />
<Story name="Its key cannot sign" parameters={{ mocks: 'ref,git-sign-failed' }} />
<Story name="Off" args={{ disabled: true }} />
