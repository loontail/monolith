<script module lang="ts">
  // The app's update as a card (the app's UpdateNotice), as the core found it: available, on its way
  // down, ready for a restart, failed; with `ground` a piece of the sheet, as in the side bar.
  import { defineMeta } from '@storybook/svelte-vite';
  import UpdateNotice from '$lib/components/shell/UpdateNotice.svelte';

  const { Story } = defineMeta({
    title: 'App/Shell/UpdateNotice',
    component: UpdateNotice,
    args: { ground: false },
  });
</script>

{#snippet card(args: { ground?: boolean })}
  <div class="w-side"><UpdateNotice {...args} /></div>
{/snippet}

<Story name="Available" parameters={{ mocks: 'ref,update-available' }} template={card} />

<Story name="Downloading" parameters={{ mocks: 'ref,update-downloading' }} template={card} />

<Story name="Ready: restart to update" parameters={{ mocks: 'ref,update-ready' }} template={card} />

<Story name="Failed" parameters={{ mocks: 'ref,update-failed' }} template={card} />

<Story
  name="On the frame, as in the side bar"
  args={{ ground: true }}
  parameters={{ frame: 'frame', mocks: 'ref,update-ready' }}
  template={card}
/>
