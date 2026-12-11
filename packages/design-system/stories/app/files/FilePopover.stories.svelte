<script module lang="ts">
  // The popover of a file's name (the app's FilePopover), opened from the header of its tab over
  // the dev mocks of the approved picture: where the file lies and what can be done with its place;
  // a text's facts are its status line's, a preview's are listed here.
  import { defineMeta } from '@storybook/svelte-vite';
  import FileTab from '$lib/components/file/FileTab.svelte';
  import { click, find, pause } from './play';
  import Sheet from './Sheet.svelte';
  import { openSetup, preview, type TabContext } from './tabs';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/FilePopover',
    render: template,
    parameters: { frame: 'bare', covers: ['$lib/components/file/FilePopover.svelte'] },
    play: async () => {
      await click('[data-file-name]');
      await find('[data-file-popover]');
      await pause(300);
    },
  });
</script>

{#snippet template(args: { width?: number }, context: TabContext)}
  <Sheet width={args.width}><FileTab tab={context.loaded.tab} visible /></Sheet>
{/snippet}

<Story
  name="A text"
  parameters={{ mocks: 'ref', setup: openSetup('atlas/crates/runtime/src/session.rs', 'edit') }}
/>

<Story name="A preview" parameters={{ mocks: 'ref', setup: openSetup('atlas/README.md') }} />

<Story name="A picture" parameters={{ mocks: 'previews', setup: preview('chart.png') }} />

<Story
  name="macOS"
  globals={{ os: 'macos' }}
  parameters={{ mocks: 'ref,os-mac', setup: openSetup('atlas/crates/runtime/src/session.rs', 'edit') }}
/>
