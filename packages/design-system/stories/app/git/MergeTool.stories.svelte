<script module lang="ts">
  // The merge tool of a file in conflict (MergeTool): each conflict a card (MergeCard) under the
  // heads of its sides (MergeHead: ours, theirs, the result), Take ours, Take theirs, Both, and the
  // result as it will be staged; the Git tab's head with the file's name and Close (`header`), or none
  // as a file's tab has it. Over the dev mocks' merge with conflicts.
  import { defineMeta } from '@storybook/svelte-vite';
  import MergeTool from '$lib/components/git/merge/MergeTool.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { ATLAS, atlas } from './atlas';
  import Sheet from './Sheet.svelte';

  const { Story } = defineMeta({
    title: 'App/Git/MergeTool',
    component: MergeTool,
    render: template,
    args: { path: 'crates/runtime/src/session.rs', header: true },
    argTypes: {
      path: { control: 'text' },
      header: { control: 'boolean' },
    },
    parameters: {
      frame: 'bare',
      mocks: 'ref,git-conflict',
      setup: async () => ({ repo: await atlas('tab', false) }),
      covers: ['$lib/components/git/merge/MergeCard.svelte', '$lib/components/git/merge/MergeHead.svelte'],
    },
  });
</script>

{#snippet template(
  args: { path: string; header?: boolean },
  { loaded, parameters }: { loaded: Record<string, unknown>; parameters: Record<string, unknown> },
)}
  <Sheet width={parameters.width as number | undefined}>
    <div class="flex min-h-0 flex-1 flex-col">
      <MergeTool
        repoId={(loaded.repo as RepoState).id}
        path={args.path}
        project={ATLAS}
        header={args.header}
      />
    </div>
  </Sheet>
{/snippet}

<Story name="A merge's conflicts" />
<Story name="Without the Git tab's head" args={{ header: false }} />
<Story name="README.md" args={{ path: 'README.md' }} />
<Story name="A rebase's" parameters={{ mocks: 'ref,git-rebase' }} />
<Story name="Narrow" parameters={{ width: 560 }} />
