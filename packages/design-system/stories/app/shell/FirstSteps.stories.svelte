<script module lang="ts">
  // What New chat cannot start without (the app's FirstSteps): a row with one action for each thing
  // that is missing, the program, an account, a project. Nothing is missing: nothing shows.
  import { defineMeta } from '@storybook/svelte-vite';
  import FirstSteps from '$lib/components/shell/FirstSteps.svelte';
  import { asInWindow } from './window';

  const { Story } = defineMeta({
    title: 'App/Shell/FirstSteps',
    component: FirstSteps,
    parameters: { setup: asInWindow() },
  });
</script>

{#snippet steps()}
  <div class="w-[700px]"><FirstSteps /></div>
{/snippet}

<Story name="No account and no project" parameters={{ mocks: 'empty' }} template={steps} />

<Story name="No program" parameters={{ mocks: 'empty,cli-missing' }} template={steps} />

<Story name="The program is too old" parameters={{ mocks: 'empty,cli-old' }} template={steps} />

<Story name="No account" parameters={{ mocks: 'ref,acc-none' }} template={steps} />

<Story name="Nothing missing: nothing shows" parameters={{ mocks: 'ref' }} template={steps} />

<Story name="Narrow" parameters={{ mocks: 'empty,cli-missing' }}>
  {#snippet template()}
    <div class="w-[360px]"><FirstSteps /></div>
  {/snippet}
</Story>
