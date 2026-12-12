<script module lang="ts">
  // The terminal's shell in Settings > Editor and terminal (the app's ShellRow): the shells that are
  // installed, the chosen one, and a chosen one that is gone. Over the dev mocks.
  import { defineMeta } from '@storybook/svelte-vite';
  import ShellRow from '$lib/components/settings/editor/ShellRow.svelte';
  import Card from './Card.svelte';
  import { pressOn } from './press';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/ShellRow',
    component: ShellRow,
    parameters: { mocks: 'ref' },
  });
</script>

<Story name="Shells" asChild><Card label="Terminal"><ShellRow /></Card></Story>
<Story name="The chosen one is gone" asChild parameters={{ mocks: 'ref,shell-gone' }}>
  <Card label="Terminal"><ShellRow /></Card>
</Story>
<Story name="Open" asChild play={pressOn('[data-setting-row="terminal-shell"] button')}>
  <div class="h-[360px]"><Card label="Terminal"><ShellRow /></Card></div>
</Story>
<Story name="macOS" asChild parameters={{ mocks: 'ref,os-mac' }} globals={{ os: 'macos' }}>
  <Card label="Terminal"><ShellRow /></Card>
</Story>
