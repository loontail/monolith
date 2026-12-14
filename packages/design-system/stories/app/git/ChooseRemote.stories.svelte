<script module lang="ts">
  // Which remote (ChooseRemote): the question an operation asks where the repository has several
  // remotes and none is its own; one row a remote. Two, and several of long names.
  import { defineMeta } from '@storybook/svelte-vite';
  import ChooseRemote from '$lib/components/git/dialogs/ChooseRemote.svelte';

  const { Story } = defineMeta({
    title: 'App/Git/ChooseRemote',
    component: ChooseRemote,
    render: template,
    args: { remotes: ['origin', 'upstream'] },
    argTypes: { remotes: { control: 'object' } },
  });
</script>

{#snippet template(args: { remotes: string[] })}
  <ChooseRemote open remotes={args.remotes} onpick={() => {}} onclose={() => {}} />
{/snippet}

<Story name="Two remotes" />
<Story
  name="Several, long names"
  args={{
    remotes: ['origin', 'upstream', 'fork-of-a-colleague-with-a-name-long-enough-to-be-cut', 'mirror'],
  }}
/>
