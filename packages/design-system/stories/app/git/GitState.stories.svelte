<script module lang="ts">
  // Why a folder or a repository shows no changes, and what can be done (GitState): the same states
  // fill the Git tab (`where: 'tab'`, a page's scale) and the Changes panel (`'panel'`). Every one the
  // dev mocks reach. Git not installed links to Git's page for the platform: see it on both.
  import { defineMeta } from '@storybook/svelte-vite';
  import GitState from '$lib/components/git/GitState.svelte';
  import { git } from '$lib/git';
  import type { RepoView } from '$lib/git/api';
  import { ATLAS, settled } from './atlas';
  import Sheet from './Sheet.svelte';

  /** The project's list read (or a moment of it, where it never ends), and the checkout that cannot be opened. */
  const read = async () => {
    await settled(git.ensure(ATLAS));
    const view = git.view(ATLAS, 'tab');
    return { view: view?.problem ? view : null };
  };

  const { Story } = defineMeta({
    title: 'App/Git/GitState',
    component: GitState,
    render: template,
    args: { where: 'tab' },
    argTypes: {
      where: { control: 'inline-radio', options: ['tab', 'panel'] },
    },
    parameters: { frame: 'bare', mocks: 'ref,git-none', setup: read },
  });
</script>

{#snippet template(args: { where?: 'tab' | 'panel' }, { loaded }: { loaded: Record<string, unknown> })}
  <Sheet width={args.where === 'panel' ? 392 : undefined}>
    <GitState projectId={ATLAS} where={args.where ?? 'tab'} view={loaded.view as RepoView | null} />
  </Sheet>
{/snippet}

<Story name="No repository" />
<Story name="No repository, in the panel" args={{ where: 'panel' }} />
<Story name="Repositories in subfolders" parameters={{ mocks: 'ref,git-nested' }} />
<Story name="One in a subfolder" parameters={{ mocks: 'ref,git-nested=one' }} />
<Story name="Being looked through" parameters={{ mocks: 'ref,git-load' }} />
<Story name="Another user's folder" parameters={{ mocks: 'ref,git-foreign' }} />
<Story
  name="Another user's folder, in the panel"
  args={{ where: 'panel' }}
  parameters={{ mocks: 'ref,git-foreign' }}
/>
<Story name="A bare repository" parameters={{ mocks: 'ref,git-bare' }} />
<Story name="A damaged repository" parameters={{ mocks: 'ref,git-damaged' }} />
<Story name="The folder is gone" parameters={{ mocks: 'ref,git-gone' }} />
<Story name="The workspace guard refuses it" parameters={{ mocks: 'ref,git-refused' }} />
<Story name="Git is not installed" parameters={{ mocks: 'ref,git-nogit' }} />
<Story
  name="Git is not installed, in the panel"
  args={{ where: 'panel' }}
  parameters={{ mocks: 'ref,git-nogit' }}
/>
<Story name="Git is too old" parameters={{ mocks: 'ref,git-oldgit' }} />
<Story name="Its state cannot be read" parameters={{ mocks: 'ref,git-unreadable' }} />
<Story
  name="Its state cannot be read, in the panel"
  args={{ where: 'panel' }}
  parameters={{ mocks: 'ref,git-unreadable' }}
/>
