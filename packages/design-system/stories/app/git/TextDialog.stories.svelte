<script module lang="ts">
  // A dialog of one text (TextDialog): Rename a branch or a remote, Rename a stash, Stash, a branch
  // from a stash. Its title, the field's label and value, what is wrong with the text under it, and
  // the action, off with what it waits for until there is a text. Every use Git has.
  import { defineMeta } from '@storybook/svelte-vite';
  import TextDialog from '$lib/components/git/dialogs/TextDialog.svelte';

  type Args = { title: string; label: string; value: string; action: string; waits: string; bad?: string };

  const { Story } = defineMeta({
    title: 'App/Git/TextDialog',
    component: TextDialog,
    render: template,
    args: {
      title: 'Rename branch task/git-hunks',
      label: 'Branch name',
      value: 'task/git-hunks',
      action: 'Rename',
      waits: 'Type the new name',
    },
    argTypes: { bad: { control: 'text', description: 'What `problem` says of any text.' } },
  });
</script>

{#snippet template(args: Args)}
  <TextDialog
    open
    title={args.title}
    label={args.label}
    value={args.value}
    problem={args.bad ? () => args.bad ?? null : undefined}
    action={args.action}
    waits={args.waits}
    onsubmit={() => {}}
    onclose={() => {}}
  />
{/snippet}

<Story name="Rename a branch" />
<Story name="A name taken" args={{ value: 'main', bad: 'A branch has this name' }} />
<Story
  name="Stash"
  args={{ title: 'Stash changes', label: 'Message', value: '', action: 'Stash', waits: 'Type a message' }}
/>
<Story
  name="Rename a stash"
  args={{
    title: 'Rename stash',
    label: 'Message',
    value: 'WIP on main',
    action: 'Rename',
    waits: 'Type the new message',
  }}
/>
<Story
  name="A branch from a stash"
  args={{ title: 'New branch', label: 'Branch name', value: '', action: 'Create', waits: 'Type a name' }}
/>
