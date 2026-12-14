<script module lang="ts">
  // The foot of the Filters popover while branches are in Solo or hidden in the graph (RefsFocus):
  // its mark and word, each branch a chip whose × takes it out, Show all at its end; chips that do
  // not fit go on to a second line, a long name is cut. As the popover's foot, 440 wide.
  import { defineMeta } from '@storybook/svelte-vite';
  import RefsFocus from '$lib/components/git/RefsFocus.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import type { Focus } from '$lib/git/solo';
  import { atlas } from './atlas';

  const focused = (focus: Focus) => async () => {
    const repo = await atlas('tab', false);
    repo.focus = focus;
    return { repo };
  };

  const { Story } = defineMeta({
    title: 'App/Git/RefsFocus',
    component: RefsFocus,
    render: template,
    parameters: {
      mocks: 'ref',
      setup: focused({ mode: 'solo', names: ['local main'] }),
    },
  });
</script>

{#snippet template(_args: Record<string, never>, { loaded }: { loaded: Record<string, unknown> })}
  <div class="w-[440px] rounded-lg border border-line p-2"><RefsFocus repo={loaded.repo as RepoState} /></div>
{/snippet}

<Story name="Solo, one branch" />
<Story
  name="Solo, several"
  parameters={{
    setup: focused({ mode: 'solo', names: ['local main', 'local task/git-hunks', 'local task/usage-ring'] }),
  }}
/>
<Story
  name="Hidden"
  parameters={{ setup: focused({ mode: 'hide', names: ['local task/usage-ring', 'remote origin/main'] }) }}
/>
<Story
  name="Many, on two lines"
  parameters={{
    mocks: 'ref,git-refs-many',
    setup: focused({
      mode: 'hide',
      names: [
        'local main',
        'local task/git-hunks',
        'local task/usage-ring',
        'local task/a-branch-name-long-enough-to-be-cut-in-its-chip',
        'remote origin/main',
      ],
    }),
  }}
/>
