<script module lang="ts">
  // Add a remote, and Publish (AddRemoteDialog): its tabs. The repositories of the profile's
  // integrations (RepoList, found by what is typed, the integrations and owners in one menu beside
  // the field, SourceMenu), New repository on a host (NewRepoForm), and By address with its check
  // (AddressCheck); the foot's line of options. Every state of the dev mocks' hosts
  // (`git-remotes:none|failed|cut|slow`); Publish on New repository with the push ticked.
  import { defineMeta } from '@storybook/svelte-vite';
  import AddRemoteDialog from '$lib/components/git/dialogs/add-remote/AddRemoteDialog.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { atlas, clicks, opens } from './atlas';
  import { profiles } from './profiles';

  const TAB = (n: number) => `[data-add-remote] [data-remote-tabs] > :nth-child(${n})`;

  const { Story } = defineMeta({
    title: 'App/Git/AddRemoteDialog',
    component: AddRemoteDialog,
    render: template,
    args: { publish: false },
    argTypes: { publish: { control: 'boolean' } },
    parameters: {
      mocks: 'ref',
      setup: async () => {
        await profiles();
        return { repo: await atlas('tab', false) };
      },
      covers: [
        '$lib/components/git/dialogs/add-remote/RepoList.svelte',
        '$lib/components/git/dialogs/add-remote/SourceMenu.svelte',
        '$lib/components/git/dialogs/add-remote/NewRepoForm.svelte',
        '$lib/components/git/dialogs/add-remote/AddressCheck.svelte',
      ],
    },
  });
</script>

{#snippet template(args: { publish?: boolean }, { loaded }: { loaded: Record<string, unknown> })}
  <AddRemoteDialog open repo={loaded.repo as RepoState} publish={args.publish} onclose={() => {}} />
{/snippet}

<Story name="The integrations' repositories" />
<Story name="Their sources" play={opens('[data-remote-sources]')} />
<Story name="The foot's options" play={clicks('[data-remote-options]')} />
<Story name="New repository" play={clicks(TAB(2))} />
<Story name="By address" play={clicks(TAB(3))} />
<Story name="Publish" args={{ publish: true }} parameters={{ mocks: 'ref,git-local' }} />
<Story name="None found" parameters={{ mocks: 'ref,git-remotes:none' }} />
<Story name="A host could not be read" parameters={{ mocks: 'ref,git-remotes:failed' }} />
<Story name="Cut at its most" parameters={{ mocks: 'ref,git-remotes:cut' }} />
<Story name="On their way" parameters={{ mocks: 'ref,git-remotes:slow' }} />
