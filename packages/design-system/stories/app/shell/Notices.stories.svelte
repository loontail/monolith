<script module lang="ts">
  // The notices (the app's Notices): the cards of what happened, at the side bar's foot (on the
  // frame, a piece of the sheet), floating at the window's corner while the side bar is folded, or in
  // the Settings window; an error stays until it is closed, an info card with an action (Undo) goes
  // by itself after a while; the app's update has its card among them (UpdateNotice).
  import { defineMeta } from '@storybook/svelte-vite';
  import Notices from '$lib/components/shell/Notices.svelte';
  import { notices } from '$lib/stores';
  import { asInWindow } from './window';

  const { Story } = defineMeta({
    title: 'App/Shell/Notices',
    component: Notices,
    args: { place: 'side' },
    argTypes: { place: { control: 'inline-radio', options: ['side', 'floating', 'window'] } },
    parameters: { frame: 'frame' },
  });

  /** A notice of each kind: an info with Undo, an error, an error of long words. */
  const some = asInWindow(() => {
    notices.push('info', 'Archived “Sketch the usage pane”', {
      action: { label: 'Undo', run: () => undefined },
      sticky: true,
    });
    notices.push('error', 'The file could not be saved: another program holds it.');
    notices.push(
      'error',
      'rust-analyzer: the workspace could not be loaded: cargo metadata failed with exit code 101 in C:\\src\\atlas\\crates\\monolith-adapter-claude-very-long-folder-name',
    );
  });
</script>

{#snippet column(args: { place: 'side' | 'floating' | 'window' })}
  <div class="flex h-[560px] w-side flex-col justify-end"><Notices {...args} /></div>
{/snippet}

{#snippet window(args: { place: 'side' | 'floating' | 'window' })}
  <div class="relative h-[560px]"><Notices {...args} /></div>
{/snippet}

<Story name="At the side bar's foot" parameters={{ mocks: 'ref', setup: some }} template={column} />

<Story
  name="Floating: the side bar folded"
  args={{ place: 'floating' }}
  parameters={{ mocks: 'ref,bare', setup: some }}
  template={window}
/>

<Story
  name="More than their place holds"
  parameters={{ mocks: 'ref,errors:8', setup: asInWindow() }}
  template={column}
/>

<Story
  name="The update is available"
  parameters={{ mocks: 'ref,update-available', setup: asInWindow() }}
  template={column}
/>

<Story
  name="The update downloads"
  parameters={{ mocks: 'ref,update-downloading', setup: asInWindow() }}
  template={column}
/>

<Story
  name="The update is ready"
  parameters={{ mocks: 'ref,update-ready', setup: asInWindow() }}
  template={column}
/>

<Story
  name="The update failed"
  parameters={{ mocks: 'ref,update-failed', setup: asInWindow() }}
  template={column}
/>

<Story
  name="The update and an error"
  parameters={{ mocks: 'ref,update-ready,errors:1', setup: asInWindow() }}
  template={column}
/>
