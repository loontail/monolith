<script module lang="ts">
  // Settings > Appearance (the app's AppearancePage): the theme, the text size and the code font,
  // over the dev mocks of the approved picture. Its choices set the app's settings store, as in the
  // window (the toolbar's theme stays the story's).
  import { defineMeta } from '@storybook/svelte-vite';
  import AppearancePage from '$lib/components/settings/AppearancePage.svelte';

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
