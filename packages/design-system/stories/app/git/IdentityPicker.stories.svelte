<script module lang="ts">
  // Who a commit is made as (IdentityPicker): the chip in the foot of the commit card with the
  // profile of the repository in view, and its menu (ProfileMenu) to pick another; without a
  // repository (Clone) a pick of a profile alone. A profile's, Git's own, none, one changed outside
  // Monolith, a pick that cannot be written, off; the menu opened as the keys open it.
  import { defineMeta } from '@storybook/svelte-vite';
  import IdentityPicker from '$lib/components/git-profiles/IdentityPicker.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { atlas, opens } from './atlas';
  import { profiles } from './profiles';

  const read = async () => {
    await profiles();
    return { repo: await atlas('panel', false) };
  };
  const TRIGGER = '[data-identity-picker]';

  const { Story } = defineMeta({
    title: 'App/Git/IdentityPicker',
    component: IdentityPicker,
    render: template,
    args: { disabled: false },
    argTypes: { disabled: { control: 'boolean' } },
    parameters: { mocks: 'ref', setup: read },
  });
</script>

{#snippet template(args: { disabled: boolean }, { loaded }: { loaded: Record<string, unknown> })}
  <div class="h-[420px] w-[360px]">
    <IdentityPicker repo={loaded.repo as RepoState} disabled={args.disabled} />
  </div>
{/snippet}

{#snippet clone(args: { disabled: boolean })}
  <div class="h-[420px] w-[360px]">
    <IdentityPicker value={null} onpick={() => {}} disabled={args.disabled} />
  </div>
{/snippet}

<Story name="A profile's" />
<Story name="Its menu" play={opens(TRIGGER)} />
<Story name="As Git says" parameters={{ mocks: 'ref,git-identity-own' }} />
<Story name="No name or e-mail" parameters={{ mocks: 'ref,git-identity-none' }} />
<Story
  name="Changed outside Monolith"
  parameters={{ mocks: 'ref,git-identity-drift' }}
  play={opens(TRIGGER)}
/>
<Story name="A pick that cannot be written" parameters={{ mocks: 'ref,git-pick-failed' }} />
<Story name="Off" args={{ disabled: true }} />
<Story name="For Clone, none picked" template={clone} />
<Story name="For Clone, its menu" template={clone} play={opens(TRIGGER)} />
