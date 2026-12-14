<script module lang="ts">
  // The list of the refs (RefsList): a row each (RefRow) with its mark, its name (what is typed
  // bold), its counts to push and pull, its worktree's chats, Solo and Hide under the pointer; one
  // group's rows (`only`), as the Filters popover's list has them, or all, a heading each. Every
  // group of the atlas, what a filter leaves, and hundreds of names drawn as they are seen.
  import { defineMeta } from '@storybook/svelte-vite';
  import RefsList from '$lib/components/git/RefsList.svelte';
  import type { GroupId } from '$lib/git/refs';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { ATLAS, atlas } from './atlas';

  const { Story } = defineMeta({
    title: 'App/Git/RefsList',
    component: RefsList,
    render: template,
    args: { only: 'local', filter: '' },
    argTypes: {
      only: {
        control: 'select',
        options: [undefined, 'local', 'remote', 'prs', 'worktrees', 'stashes', 'tags'],
      },
      filter: { control: 'text' },
    },
    parameters: {
      mocks: 'ref',
      setup: async () => ({ repo: await atlas('tab', false) }),
      covers: ['$lib/components/git/RefRow.svelte'],
    },
  });
</script>

{#snippet template(
  args: { only?: GroupId; filter?: string },
  { loaded }: { loaded: Record<string, unknown> },
)}
  <div class="flex h-[420px] w-[280px] flex-col overflow-hidden rounded-pop border border-line p-2">
    <RefsList projectId={ATLAS} repo={loaded.repo as RepoState} only={args.only} filter={args.filter ?? ''} />
  </div>
{/snippet}

<Story name="Local" />
<Story name="Remote" args={{ only: 'remote' }} />
<Story name="Pull requests" args={{ only: 'prs' }} />
<Story name="Worktrees" args={{ only: 'worktrees' }} />
<Story
  name="Worktrees with chats"
  args={{ only: 'worktrees' }}
  parameters={{ mocks: 'ref,git-worktree,git-worktree-crowd' }}
/>
<Story name="Stashes" args={{ only: 'stashes' }} />
<Story name="Tags" args={{ only: 'tags' }} />
<Story name="Every group" args={{ only: undefined }} />
<Story name="Filtered" args={{ only: undefined, filter: 'task' }} />
<Story name="Hundreds of branches" parameters={{ mocks: 'ref,git-refs-many' }} />
