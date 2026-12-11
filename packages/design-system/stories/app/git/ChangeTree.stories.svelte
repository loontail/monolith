<script module lang="ts">
  // A card of changed files as a tree of their folders (ChangeTree), as Commit details shows a
  // commit's files in Tree: the rows of the list under folders that fold, the selected one, a long
  // tree that scrolls on its own. The files are the dev mocks' changes of the atlas.
  import { defineMeta } from '@storybook/svelte-vite';
  import ChangeTree from '$lib/components/git/ChangeTree.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { atlas } from './atlas';
  import Sheet from './Sheet.svelte';

  const { Story } = defineMeta({
    title: 'App/Git/ChangeTree',
    component: ChangeTree,
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'ref',
      setup: async () => ({ repo: await atlas('panel', false) }),
    },
  });
</script>

{#snippet template(
  _args: Record<string, never>,
  { loaded, parameters }: { loaded: Record<string, unknown>; parameters: Record<string, unknown> },
)}
  {@const repo = loaded.repo as RepoState}
  <Sheet width={392}>
    <div class="flex min-h-0 flex-1 flex-col px-1.5 py-2">
      <ChangeTree
        label="Files"
        entries={repo.files}
        selected={(e) => e === repo.files[0]}
        onopen={() => {}}
        more={parameters.more as string | undefined}
      />
    </div>
  </Sheet>
{/snippet}

<Story name="The changes as a tree" />
<Story name="Long names in deep folders" parameters={{ mocks: 'ref,git-split' }} />
<Story name="Thousands of files" parameters={{ mocks: 'ref,git-many', more: '2 600 more files' }} />
