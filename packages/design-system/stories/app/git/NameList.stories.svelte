<script module lang="ts">
  // A few files or commits in a dialog, in a card, and that there are more (NameList): what a
  // dialog would lose, listed the same way. Files and commits, fewer than the most, more, and a name
  // too long for its line. As a dialog has it, 420 wide.
  import { defineMeta } from '@storybook/svelte-vite';
  import NameList from '$lib/components/git/dialogs/NameList.svelte';

  const FILES = [
    'crates/runtime/src/session.rs',
    'crates/runtime/tests/resize.rs',
    'crates/pty/src/lib.rs',
    'README.md',
    'docs/adr/0030-viewers.md',
  ];

  const { Story } = defineMeta({
    title: 'App/Git/NameList',
    component: NameList,
    render: template,
    args: { names: FILES.slice(0, 3), most: 3, more: false, of: 'files' },
    argTypes: {
      of: { control: 'inline-radio', options: ['files', 'commits'] },
      names: { control: 'object' },
    },
  });
</script>

{#snippet template(args: { names: string[]; most: number; more?: boolean; of?: 'files' | 'commits' })}
  <div class="w-[420px]"><NameList names={args.names} most={args.most} more={args.more} of={args.of} /></div>
{/snippet}

<Story name="Files" />
<Story name="More than it shows" args={{ names: FILES, most: 3, more: true }} />
<Story
  name="Commits"
  args={{ names: ['Clamp terminal resize to the runtime limits', 'Add a resize test'], of: 'commits' }}
/>
<Story
  name="A long name"
  args={{ names: ['crates/runtime/src/a/path/that/goes/on/and/on/without/end/session_resize_clamp.rs'] }}
/>
