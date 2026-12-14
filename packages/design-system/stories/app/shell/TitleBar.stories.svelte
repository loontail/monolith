<script module lang="ts">
  // The title bar of the frameless window (the app's TitleBar), on the frame, over the dev mocks: the
  // side bar's toggle, the tab strip, the gap that drags the window, the layout group (the right
  // column's buttons, PanelButtons, and the terminal's toggle) and, on Windows, the window's controls;
  // on macOS the toggle leaves the traffic lights their room and there are no controls.
  import { defineMeta } from '@storybook/svelte-vite';
  import PanelButtons from '$lib/components/shell/PanelButtons.svelte';
  import TitleBar from '$lib/components/shell/TitleBar.svelte';
  import { asInWindow, startingInWindow } from './window';

  const { Story } = defineMeta({
    title: 'App/Shell/TitleBar',
    component: TitleBar,
    parameters: { frame: 'frame', setup: asInWindow() },
  });
</script>

{#snippet bar()}
  <TitleBar />
{/snippet}

{#snippet buttons()}
  <div class="flex h-bar items-center"><PanelButtons /></div>
{/snippet}

<Story name="A chat on screen" parameters={{ mocks: 'ref,open:done' }} template={bar} />

<Story
  name="Git, a file and a chat"
  parameters={{ mocks: 'ref,open:done,tabs:git=atlas+file=atlas/README.md+chat' }}
  template={bar}
/>

<Story
  name="The right column and the terminal open"
  parameters={{ mocks: 'ref,open:working,column:files,panel:files,terminal' }}
  template={bar}
/>

<Story name="The side bar folded" parameters={{ mocks: 'ref,open:done,bare' }} template={bar} />

<Story name="New chat of a project" parameters={{ mocks: 'ref,tabs:new=atlas' }} template={bar} />

<Story
  name="Before the window has its tabs"
  parameters={{ mocks: 'ref,chats-slow', start: false, setup: startingInWindow() }}
  template={bar}
/>

<Story name="macOS" globals={{ os: 'macos' }} parameters={{ mocks: 'ref,open:done' }} template={bar} />

<Story name="Panel buttons beside a chat" parameters={{ mocks: 'ref,open:done' }} template={buttons} />

<Story
  name="Panel buttons, Files lit"
  parameters={{ mocks: 'ref,open:working,column:files,panel:files' }}
  template={buttons}
/>

<Story name="Panel buttons beside New chat" parameters={{ mocks: 'ref,tabs:new=atlas' }} template={buttons} />
