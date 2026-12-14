<script module lang="ts">
  // The window's tab strip (the app's TabStrip), on the frame, over the dev mocks: the head tab (the
  // chat, New chat or Inbox), the documents' tabs after it (a Tab each), "+N" where they do not fit,
  // and the + (PlusMenu). A tab's mark says what its chat does; a file with edits no save holds has
  // its dot; two files of one name tell their folders.
  import { defineMeta } from '@storybook/svelte-vite';
  import TabStrip from '$lib/components/shell/TabStrip.svelte';
  import { asInWindow } from './window';

  const { Story } = defineMeta({
    title: 'App/Shell/TabStrip',
    component: TabStrip,
    parameters: {
      frame: 'frame',
      setup: asInWindow(),
      covers: ['$lib/components/shell/Tab.svelte'],
    },
  });
</script>

{#snippet strip()}
  <div class="flex h-control-md items-center"><TabStrip /></div>
{/snippet}

<Story
  name="Git, a file and a chat"
  parameters={{ mocks: 'ref,open:done,tabs:git=atlas+file=atlas/README.md+chat' }}
  template={strip}
/>

<Story
  name="A file on screen"
  parameters={{ mocks: 'ref,open:done,tabs:git=atlas+file=atlas/README.md' }}
  template={strip}
/>

<Story name="A chat that works" parameters={{ mocks: 'ref,open:working' }} template={strip} />

<Story name="A chat that needs the user" parameters={{ mocks: 'ref,open:decide' }} template={strip} />

<Story name="New chat" parameters={{ mocks: 'ref,tabs:new=atlas' }} template={strip} />

<Story name="The Inbox" parameters={{ mocks: 'ref,open:done,tabs:inbox' }} template={strip} />

<Story
  name="A page and a plan"
  parameters={{ mocks: 'demo,plan-approved,open:m2,tabs:browser=localhost:5173+doc=m2' }}
  template={strip}
/>

<Story
  name="Two files of one name"
  parameters={{ mocks: 'ref,open:done,tabs:file=atlas/Cargo.toml+file=atlas/crates/runtime/Cargo.toml' }}
  template={strip}
/>

<Story
  name="Edits no save holds"
  parameters={{ mocks: 'ref,open:done,autosave-off,draft:atlas/README.md,tabs:file=atlas/README.md' }}
  template={strip}
/>

<Story
  name="More tabs than fit"
  parameters={{
    mocks:
      'ref,open:done,tabs:git=atlas+file=atlas/README.md+file=atlas/Cargo.toml+file=atlas/crates/runtime/src/session.rs+browser=localhost:5173+file=atlas/docs/report.html+untitled=atlas+chat',
  }}
>
  {#snippet template()}
    <div class="flex h-control-md w-[620px] items-center"><TabStrip /></div>
  {/snippet}
</Story>

<Story
  name="A tab by the keys"
  parameters={{
    mocks: 'ref,open:done,tabs:git=atlas+file=atlas/README.md+chat',
    pseudo: { 'focus-visible': '[data-measure="tab"]' },
  }}
  template={strip}
/>

<Story
  name="A tab under the pointer"
  parameters={{
    mocks: 'ref,open:done,tabs:git=atlas+file=atlas/README.md+chat',
    pseudo: { hover: '[data-measure="tab"][aria-selected="false"]' },
  }}
  template={strip}
/>
