<script module lang="ts">
  // The repository a Git view shows (RepoButton): its sign (a book; a worktree's folder), its name and,
  // where there is more than one to show, a chevron that makes it the picker (RepoMenu, under it). At
  // the start of the graph's head (`place: 'tools'`, 32 high as the tools) and at the end of the
  // Changes window's head beside a chat (`'head'`, on its baseline). One repository, several, a
  // worktree, under the pointer, the menu open, a long name in little room.
  import { defineMeta } from '@storybook/svelte-vite';
  import RepoButton from '$lib/components/git/RepoButton.svelte';
  import type { RepoView } from '$lib/git/api';
  import { Bar } from '../../../src';
  import { ATLAS, atlas, opens } from './atlas';

  type Place = 'tools' | 'head';

  const read = async () => {
    const repo = await atlas('tab', false);
    return { view: repo.view };
  };

  const { Story } = defineMeta({
    title: 'App/Git/RepoButton',
    component: RepoButton,
    render: template,
    args: { place: 'tools' },
    argTypes: { place: { control: 'inline-radio', options: ['tools', 'head'] } },
    parameters: { mocks: 'ref,git-repos', setup: read },
  });
</script>

{#snippet template(
  args: { place?: Place },
  { loaded, parameters }: { loaded: Record<string, unknown>; parameters: Record<string, unknown> },
)}
  {@const place = args.place ?? 'tools'}
  <div style:width={parameters.width ? `${parameters.width}px` : undefined} class="@container/head">
    <Bar inset={place === 'tools' ? 'tools' : 'panel'}>
      <span class="relative flex min-w-0 items-center">
        <RepoButton
          projectId={ATLAS}
          where="tab"
          view={(loaded.view as RepoView | undefined) ?? null}
          {place}
        />
      </span>
    </Bar>
  </div>
{/snippet}

<Story name="Several, in the graph's head" />
<Story name="Several, in a pane's head" args={{ place: 'head' }} />
<Story name="One repository" parameters={{ mocks: 'ref' }} />
<Story name="A worktree" parameters={{ mocks: 'ref,git-worktree' }} />
<Story name="Under the pointer" parameters={{ pseudo: { hover: '[data-git-repository="picker"]' } }} />
<Story name="Focused" parameters={{ pseudo: { 'focus-visible': '[data-git-repository="picker"]' } }} />
<Story name="Its menu open" play={opens('[data-git-repository="picker"]')} />
<Story name="A long name in little room" parameters={{ mocks: 'ref,git-repos,git-long-names', width: 200 }} />
<Story
  name="A pane's head under 360 px: its sign alone"
  args={{ place: 'head' }}
  parameters={{ width: 300 }}
/>
