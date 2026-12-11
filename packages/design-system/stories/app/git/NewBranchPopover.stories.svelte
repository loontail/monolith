<script module lang="ts">
  // New branch (NewBranchPopover): its name, From (HEAD, or the commit, branch or tag it was opened
  // on; NewBranchStart lists them), Check it out, and Create; why a name cannot be one. From HEAD, from
  // a commit of the graph, and with no commit yet.
  import { defineMeta } from '@storybook/svelte-vite';
  import NewBranchPopover from '$lib/components/git/NewBranchPopover.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import Anchored from './Anchored.svelte';
  import { atlas, commits } from './atlas';

  const from = (pick: (repo: RepoState) => string | null) => async () => {
    const repo = await atlas('tab');
    const start = pick(repo);
    return { repo, start, from: start ? start.slice(0, 7) : (repo.head?.label ?? '') };
  };

  const { Story } = defineMeta({
    title: 'App/Git/NewBranchPopover',
    component: NewBranchPopover,
    render: template,
    args: { align: 'start' },
    argTypes: {
      align: { control: 'inline-radio', options: ['start', 'center', 'end'] },
    },
    parameters: { mocks: 'ref', setup: from(() => null) },
  });
</script>

{#snippet template(
  args: { align?: 'start' | 'center' | 'end' },
  { loaded }: { loaded: Record<string, unknown> },
)}
  <div class="h-[360px]">
    <Anchored label="New branch">
      {#snippet children(anchor)}
        <NewBranchPopover
          repo={loaded.repo as RepoState}
          start={loaded.start as string | null}
          from={loaded.from as string}
          {anchor}
          align={args.align}
          open
        />
      {/snippet}
    </Anchored>
  </div>
{/snippet}

<Story name="From HEAD" />
<Story name="From a commit" parameters={{ setup: from((repo) => commits(repo)[3] ?? null) }} />
<Story name="No commit yet" parameters={{ mocks: 'ref,git-unborn' }} />
