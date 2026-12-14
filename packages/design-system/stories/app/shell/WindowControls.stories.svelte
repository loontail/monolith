<script module lang="ts">
  // The window's own controls on Windows (the app's WindowControls): minimize, maximize or restore, and
  // close, as Windows 11 draws its caption buttons, 46 px cells over the title bar's height. Dimmed
  // while the window is not the active one; close turns red under the pointer and pressed.
  import { defineMeta } from '@storybook/svelte-vite';
  import WindowControls from '$lib/components/shell/WindowControls.svelte';
  import { win } from '$lib/stores';

  const { Story } = defineMeta({
    title: 'App/Shell/WindowControls',
    component: WindowControls,
    parameters: { frame: 'frame', mocks: 'ref', start: false },
  });

  /** The window as the system has it: maximized or not, the active one or not. */
  const as =
    ({ maximized = false, focused = true }: { maximized?: boolean; focused?: boolean }) =>
    async () => {
      win.init();
      win.maximized = maximized;
      window.dispatchEvent(new Event(focused ? 'focus' : 'blur'));
      return {};
    };
</script>

{#snippet controls()}
  <div class="flex h-bar justify-end"><WindowControls /></div>
{/snippet}

<Story name="The active window" parameters={{ setup: as({}) }} template={controls} />

<Story name="Maximized: Restore" parameters={{ setup: as({ maximized: true }) }} template={controls} />

<Story name="Another window is active" parameters={{ setup: as({ focused: false }) }} template={controls} />

<Story
  name="Minimize under the pointer"
  parameters={{ setup: as({}), pseudo: { hover: 'span:first-child button' } }}
  template={controls}
/>

<Story
  name="Close under the pointer"
  parameters={{ setup: as({}), pseudo: { hover: '.close button' } }}
  template={controls}
/>

<Story
  name="Close pressed"
  parameters={{ setup: as({}), pseudo: { hover: '.close button', active: '.close button' } }}
  template={controls}
/>

<Story
  name="Close by the keys"
  parameters={{ setup: as({}), pseudo: { 'focus-visible': '.close button' } }}
  template={controls}
/>
