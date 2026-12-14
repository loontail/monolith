<script module lang="ts">
  // The list New branch's From opens (NewBranchStart): where you are (HEAD, the commit selected in the
  // graph), the branches here and on the remotes, the tags, a commit whose digits are typed; the one
  // chosen ticked. Each group draws its first rows, typing finds the others.
  import { defineMeta } from '@storybook/svelte-vite';
  import NewBranchStart, { type BranchStart } from '$lib/components/git/NewBranchStart.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import Anchored from './Anchored.svelte';
  import { atlas, commits } from './atlas';

  const HEAD: BranchStart = { kind: 'head', oid: null, label: 'main' };

  const read =
    (then: (repo: RepoState) => void = () => {}) =>
    async () => {
      const repo = await atlas('tab');
      then(repo);
      return { repo };
    };

  const { Story } = defineMeta({
    title: 'App/Git/NewBranchStart',
    component: NewBranchStart,
    render: template,
    args: { chosen: HEAD },
    argTypes: { chosen: { control: 'object' } },
    parameters: { mocks: 'ref', setup: read() },
  });
</script>

{#snippet template(args: { chosen: BranchStart }, { loaded }: { loaded: Record<string, unknown> })}
  <div class="h-[520px]">
    <Anchored label="From main">
      {#snippet children(anchor)}
        <NewBranchStart
          repo={loaded.repo as RepoState}
          {anchor}
          chosen={args.chosen}
          open
          onpick={() => {}}
        />
      {/snippet}
    </Anchored>
  </div>
{/snippet}

<Story name="From HEAD" />
<Story name="A commit selected" parameters={{ setup: read((repo) => repo.show(commits(repo)[3] ?? '')) }} />
<Story name="A tag chosen" args={{ chosen: { kind: 'tag', oid: null, label: 'v0.4.0' } }} />
<Story name="Hundreds of names" parameters={{ mocks: 'ref,git-refs-many' }} />
