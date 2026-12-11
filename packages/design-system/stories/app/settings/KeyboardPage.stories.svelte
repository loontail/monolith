<script module lang="ts">
  // Settings > Keyboard (the app's KeyboardPage): the actions whose keys can be chosen, with their
  // keys now, over the dev mocks. The stories with keys press them as the user would: a click on a
  // row's keys starts recording, the next chord is taken.
  import { defineMeta } from '@storybook/svelte-vite';
  import KeyboardPage from '$lib/components/settings/KeyboardPage.svelte';
  import Pane from './Pane.svelte';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/KeyboardPage',
    component: KeyboardPage,
    parameters: { frame: 'frame', mocks: 'ref' },
  });

  /** A click on the keys of an action's row, then `chord` pressed (`code` and its modifiers). */
  const press =
    (action: string, chord?: { code: string; ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean }) =>
    async ({ canvasElement }: { canvasElement: HTMLElement }) => {
      const keys = canvasElement.querySelector<HTMLElement>(
        `[data-setting-row="key-${action}"] [data-key-recorder]`,
      );
      keys?.click();
      if (!chord) return;
      await new Promise((done) => requestAnimationFrame(done));
      window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...chord }));
    };
</script>

<Story name="Keyboard">
  {#snippet template()}<Pane><KeyboardPage /></Pane>{/snippet}
</Story>

<Story name="Narrow window">
  {#snippet template()}<Pane narrow><KeyboardPage /></Pane>{/snippet}
</Story>

<Story name="Recording" play={press('search')}>
  {#snippet template()}<Pane><KeyboardPage /></Pane>{/snippet}
</Story>

<Story name="Keys another action has" play={press('search', { code: 'KeyN', ctrlKey: true })}>
  {#snippet template()}<Pane><KeyboardPage /></Pane>{/snippet}
</Story>

<Story name="Keys that need Ctrl or Alt" play={press('search', { code: 'KeyQ' })}>
  {#snippet template()}<Pane><KeyboardPage /></Pane>{/snippet}
</Story>

<Story
  name="Changed keys, then Reset"
  play={press('search', { code: 'KeyY', ctrlKey: true, shiftKey: true })}
>
  {#snippet template()}<Pane><KeyboardPage /></Pane>{/snippet}
</Story>

<Story
  name="Not saved"
  parameters={{ mocks: 'ref,settings-refused' }}
  play={press('search', { code: 'KeyY', ctrlKey: true, shiftKey: true })}
>
  {#snippet template()}<Pane><KeyboardPage /></Pane>{/snippet}
</Story>

<Story name="macOS" parameters={{ mocks: 'ref,os-mac' }} globals={{ os: 'macos' }}>
  {#snippet template()}<Pane><KeyboardPage /></Pane>{/snippet}
</Story>
