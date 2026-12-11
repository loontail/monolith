<script module lang="ts">
  // The address of a repository in a dialog (AddressField): what is wrong with it said under the
  // field: not an address, an address of the wrong kind, one with a secret in it, plain http.
  // Empty, right, each problem, and off. As a dialog has it, 420 wide.
  import { defineMeta } from '@storybook/svelte-vite';
  import AddressField from '$lib/components/git/dialogs/AddressField.svelte';

  const { Story } = defineMeta({
    title: 'App/Git/AddressField',
    component: AddressField,
    render: template,
    args: { value: 'https://github.com/example/atlas.git', disabled: false },
    argTypes: { value: { control: 'text' }, disabled: { control: 'boolean' } },
  });
</script>

{#snippet template(args: { value: string; disabled?: boolean })}
  <div class="w-[420px]">
    <AddressField value={args.value} disabled={args.disabled} onchange={() => {}} />
  </div>
{/snippet}

<Story name="An address" />
<Story name="Empty" args={{ value: '' }} />
<Story name="By SSH" args={{ value: 'git@github.com:example/atlas.git' }} />
<Story name="Not an address" args={{ value: 'atlas repo' }} />
<Story name="A secret in it" args={{ value: 'https://sam:hunter2@git.example.com/atlas.git' }} />
<Story name="Plain http" args={{ value: 'http://git.example.com/atlas.git' }} />
<Story name="Off" args={{ disabled: true }} />
