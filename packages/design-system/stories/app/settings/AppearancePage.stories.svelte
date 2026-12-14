<script module lang="ts">
  // Settings > Appearance (the app's AppearancePage): the theme, the text size and the code font,
  // over the dev mocks of the approved picture. Its choices set the app's settings store, as in the
  // window (the toolbar's theme stays the story's).
  import { defineMeta } from '@storybook/svelte-vite';
  import AppearancePage from '$lib/components/settings/AppearancePage.svelte';
  import Pane from './Pane.svelte';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/AppearancePage',
    component: AppearancePage,
    parameters: { mocks: 'ref' },
  });
</script>

<Story name="Appearance">
  {#snippet template()}
    <div class="max-w-doc"><AppearancePage /></div>
  {/snippet}
</Story>

<Story name="In the window" parameters={{ frame: 'frame' }}>
  {#snippet template()}<Pane><AppearancePage /></Pane>{/snippet}
</Story>

<Story name="Narrow window" parameters={{ frame: 'frame' }}>
  {#snippet template()}<Pane narrow><AppearancePage /></Pane>{/snippet}
</Story>

<Story name="The code font is not installed any more" parameters={{ frame: 'frame', mocks: 'ref,font-gone' }}>
  {#snippet template()}<Pane><AppearancePage /></Pane>{/snippet}
</Story>

<Story name="Large text" parameters={{ frame: 'frame' }} globals={{ textSize: 'large' }}>
  {#snippet template()}<Pane><AppearancePage /></Pane>{/snippet}
</Story>

<Story name="macOS" parameters={{ frame: 'frame', mocks: 'ref,os-mac' }} globals={{ os: 'macos' }}>
  {#snippet template()}<Pane><AppearancePage /></Pane>{/snippet}
</Story>
