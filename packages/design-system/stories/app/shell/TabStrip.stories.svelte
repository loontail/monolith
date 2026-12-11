<script module lang="ts">
  // The window's tab strip (the app's TabStrip), on the frame, over the dev mocks of the approved
  // picture with a Git tab, a file and a chat open; the chat's tab is the one on screen.
  import { defineMeta } from '@storybook/svelte-vite';
  import TabStrip from '$lib/components/shell/TabStrip.svelte';

  const { Story } = defineMeta({
    title: 'App/Shell/TabStrip',
    component: TabStrip,
    parameters: { frame: 'frame' },
  });
</script>

<Story
  name="Git, a file and a chat"
  parameters={{ mocks: 'ref,open:done,tabs:git=atlas+file=atlas/README.md+chat' }}
>
  {#snippet template()}
    <div class="flex h-control-md items-center"><TabStrip /></div>
  {/snippet}
</Story>
