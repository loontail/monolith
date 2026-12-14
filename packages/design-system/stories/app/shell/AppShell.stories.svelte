<script module lang="ts">
  // The whole window (the app's AppShell) over the dev mocks, as `?devMocks=<flags>` has it: the title
  // bar with its tabs, the side bar, the islands of the tab on screen, the right column, the terminal
  // in the main island's foot, the problems' strip, the notices and the dialogs over it all. The
  // window starts itself (`start: false`: the mocks alone, then the window's own start). The toolbar's
  // platform decides the window's controls (Windows) or the traffic lights' room (macOS); a narrow
  // window is the story shot at 900 x 560 (`shoot -- --size=900x560`), where the column floats.
  // A core that does not answer keeps the settings unread: the window has their defaults' look
  // (Dusk), whatever the toolbar says.
  import { defineMeta } from '@storybook/svelte-vite';
  import AppShell from '$lib/components/shell/AppShell.svelte';
  import { withLook } from './window';

  const { Story } = defineMeta({
    title: 'App/Shell/AppShell',
    component: AppShell,
    parameters: {
      frame: 'bare',
      start: false,
      setup: withLook(),
      covers: [
        '$lib/components/shell/CenterArea.svelte',
        '$lib/components/shell/views/ChatTab.svelte',
        '$lib/components/shell/views/NewTab.svelte',
        '$lib/components/shell/views/DocTab.svelte',
      ],
    },
  });
</script>

{#snippet window()}
  <AppShell />
{/snippet}

<Story name="The approved picture" parameters={{ mocks: 'ref,open:done' }} template={window} />

<Story
  name="Git, a file and a chat"
  parameters={{ mocks: 'ref,open:done,tabs:git=atlas+file=atlas/README.md+chat' }}
  template={window}
/>

<Story name="A chat that works" parameters={{ mocks: 'ref,open:working' }} template={window} />

<Story
  name="With the right column"
  parameters={{ mocks: 'ref,open:working,column:files,panel:files' }}
  template={window}
/>

<Story name="With the terminal" parameters={{ mocks: 'ref,open:done,terminal' }} template={window} />

<Story name="Without the side bar" parameters={{ mocks: 'ref,open:done,bare' }} template={window} />

<Story name="New chat" parameters={{ mocks: 'ref,tabs:new=atlas' }} template={window} />

<Story
  name="A plan as a document"
  parameters={{ mocks: 'demo,plan-approved,tabs:doc=m2' }}
  template={window}
/>

<Story name="The Inbox" parameters={{ mocks: 'ref,open:working,tabs:git=atlas+inbox' }} template={window} />

<Story name="First start: nothing yet" parameters={{ mocks: 'empty' }} template={window} />

<Story
  name="A problem over the content"
  parameters={{ mocks: 'ref,open:done,storage-failed' }}
  template={window}
/>

<Story name="The core does not answer" parameters={{ mocks: 'core-down' }} template={window} />

<Story name="Errors among the notices" parameters={{ mocks: 'ref,open:done,errors:3' }} template={window} />

<Story name="An update is ready" parameters={{ mocks: 'ref,open:done,update-ready' }} template={window} />

<Story
  name="Search over the window"
  parameters={{ mocks: 'ref,open:done,search:resize' }}
  template={window}
/>

<Story name="Many projects and chats" parameters={{ mocks: 'many' }} template={window} />

<Story name="Loading: everything slow" parameters={{ mocks: 'ref,slow,chats-slow' }} template={window} />
