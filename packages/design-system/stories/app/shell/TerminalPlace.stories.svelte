<script module lang="ts">
  // The terminal's place in the foot of the view's main island (the app's TerminalPlace): its edge
  // drags its height, its panel loads when it first opens; a shell that never starts, may not start,
  // is not installed, or is asked for a folder that is gone.
  import { defineMeta } from '@storybook/svelte-vite';
  import TerminalPlace from '$lib/components/shell/TerminalPlace.svelte';
  import { asInWindow } from './window';

  const { Story } = defineMeta({
    title: 'App/Shell/TerminalPlace',
    component: TerminalPlace,
    args: { centre: 640 },
    parameters: { frame: 'frame', setup: asInWindow() },
  });
</script>

{#snippet place(args: { centre: number })}
  <div class="relative h-[640px] overflow-hidden rounded-lg surface-sheet"><TerminalPlace {...args} /></div>
{/snippet}

<Story name="Open" parameters={{ mocks: 'ref,open:done,terminal' }} template={place} />

<Story name="Short of room" args={{ centre: 320 }} parameters={{ mocks: 'ref,open:done,terminal' }}>
  {#snippet template(args)}
    <div class="relative h-[320px] overflow-hidden rounded-lg surface-sheet"><TerminalPlace {...args} /></div>
  {/snippet}
</Story>

<Story
  name="A shell never starts"
  parameters={{ mocks: 'ref,open:done,terminal,terminal-slow' }}
  template={place}
/>

<Story
  name="No shell may start"
  parameters={{ mocks: 'ref,open:done,terminal,terminal-refused' }}
  template={place}
/>

<Story
  name="No shell is installed"
  parameters={{ mocks: 'ref,open:done,terminal,terminal-none' }}
  template={place}
/>

<Story
  name="The folder is gone"
  parameters={{ mocks: 'ref,open:done,terminal,terminal-gone' }}
  template={place}
/>

<Story name="Closed: nothing" parameters={{ mocks: 'ref,open:done' }} template={place} />
