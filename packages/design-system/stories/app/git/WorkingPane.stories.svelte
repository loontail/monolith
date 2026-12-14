<script module lang="ts">
  // The uncommitted changes of a checkout and the commit at their foot (WorkingPane), as the Changes
  // panel has it beside a chat (`where: 'panel'`) and beside the Git tab (`'tab'`): the banner of
  // what the checkout is in the middle of (OpBanner), its conflicts, files not staged and staged
  // (FileList), what runs (OpStatus), and the message with its author and the commit button
  // (CommitBlock). Every state of the changes the dev mocks reach.
  import { defineMeta } from '@storybook/svelte-vite';
  import WorkingPane from '$lib/components/git/WorkingPane.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { ATLAS, atlas } from './atlas';
  import Sheet from './Sheet.svelte';

  const read =
    (then: (repo: RepoState) => void = () => {}) =>
    async () => {
      const repo = await atlas('panel', false);
      then(repo);
      return { repo };
    };

  const { Story } = defineMeta({
    title: 'App/Git/WorkingPane',
    component: WorkingPane,
    render: template,
    args: { where: 'panel' },
    argTypes: {
      where: { control: 'inline-radio', options: ['panel', 'tab'] },
    },
    parameters: { frame: 'bare', mocks: 'ref', setup: read() },
  });
</script>

{#snippet template(args: { where?: 'panel' | 'tab' }, { loaded }: { loaded: Record<string, unknown> })}
  <Sheet width={392}>
    <WorkingPane projectId={ATLAS} repo={loaded.repo as RepoState} where={args.where ?? 'panel'} />
  </Sheet>
{/snippet}

<Story name="The reference" />
<Story name="Beside the Git tab" args={{ where: 'tab' }} />
<Story
  name="A message typed"
  parameters={{ setup: read((repo) => void (repo.draft = 'Clamp terminal resize to the runtime limits')) }}
/>
<Story
  name="Amend"
  parameters={{ mocks: 'ref,git-clean', setup: read((repo) => void (repo.amend = true)) }}
/>
<Story name="Nothing to commit" parameters={{ mocks: 'ref,git-clean' }} />
<Story name="Everything staged" parameters={{ mocks: 'ref,git-staged' }} />
<Story name="Thousands of files" parameters={{ mocks: 'ref,git-many' }} />
<Story name="Long names in deep folders" parameters={{ mocks: 'ref,git-split' }} />
<Story name="A picture, a binary and a submodule" parameters={{ mocks: 'ref,git-diff-states' }} />
<Story name="A merge with conflicts" parameters={{ mocks: 'ref,git-conflict' }} />
<Story name="A rebase with conflicts" parameters={{ mocks: 'ref,git-rebase' }} />
<Story name="No commit yet" parameters={{ mocks: 'ref,git-unborn' }} />
<Story name="Committing as Git says" parameters={{ mocks: 'ref,git-identity-own' }} />
<Story name="No name or e-mail" parameters={{ mocks: 'ref,git-identity-none' }} />
