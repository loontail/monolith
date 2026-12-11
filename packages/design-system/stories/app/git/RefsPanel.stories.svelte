<script module lang="ts">
  // What the head's Filters holds (RefsPanel): the find line with its + (RefsCreate), the rail of
  // the groups (Local, Remote, Pull requests, Worktrees, Stashes, Tags) and the chosen group's list
  // (RefsList), the foot of Solo or Hidden (RefsFocus). As its popover has it, 456 wide: every group
  // the dev mocks fill, hundreds of names, none at all, and the pull requests' every state.
  import { defineMeta } from '@storybook/svelte-vite';
  import RefsPanel from '$lib/components/git/RefsPanel.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { ATLAS, atlas } from './atlas';

  const read =
    (then: (repo: RepoState) => void = () => {}) =>
    async () => {
      const repo = await atlas('tab', false);
      then(repo);
      return { repo };
    };

  const { Story } = defineMeta({
    title: 'App/Git/RefsPanel',
    component: RefsPanel,
    render: template,
    parameters: { mocks: 'ref', setup: read() },
  });
</script>

{#snippet template(_args: Record<string, never>, { loaded }: { loaded: Record<string, unknown> })}
  <div
    class="flex h-[420px] w-[456px] flex-col overflow-hidden rounded-pop border border-line-strong surface-ground shadow-pop"
  >
    <RefsPanel projectId={ATLAS} repo={loaded.repo as RepoState} ondone={() => {}} />
  </div>
{/snippet}

<Story name="The reference" />
<Story
  name="Solo at its foot"
  parameters={{ setup: read((repo) => void (repo.focus = { mode: 'solo', names: ['local main'] })) }}
/>
<Story name="Hundreds of names" parameters={{ mocks: 'ref,git-refs-many' }} />
<Story name="No remote" parameters={{ mocks: 'ref,git-local' }} />
<Story name="No commit yet" parameters={{ mocks: 'ref,git-unborn' }} />
<Story name="A worktree whose folder is gone" parameters={{ mocks: 'ref,git-worktree-gone' }} />
<Story name="Pull requests on their way" parameters={{ mocks: 'ref,slow' }} />
<Story name="Pull requests failed" parameters={{ mocks: 'ref,git-prs:error' }} />
<Story name="No pull request" parameters={{ mocks: 'ref,git-prs:none' }} />
<Story name="Pull requests need a sign-in" parameters={{ mocks: 'ref,git-prs:signin' }} />
