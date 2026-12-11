<script module lang="ts">
  // The menu of a file's text (the app's EditorMenu), opened with the right button on a line of the
  // editor over the dev mocks of the approved picture: the clipboard, go to, the language server's
  // actions, Blame's commit of the line.
  import { defineMeta } from '@storybook/svelte-vite';
  import FileTab from '$lib/components/file/FileTab.svelte';
  import { find, pause, rightClick } from './play';
  import Sheet from './Sheet.svelte';
  import { openSetup, type TabContext } from './tabs';

  const SESSION = 'atlas/crates/runtime/src/session.rs';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/EditorMenu',
    render: template,
    parameters: { frame: 'bare', mocks: 'ref', covers: ['$lib/components/file/EditorMenu.svelte'] },
    play: async () => {
      await find('[data-file-tab] .cm-line');
      await pause(300);
      await rightClick('[data-file-tab] .cm-line:nth-child(3)');
      await find('[data-overlay="menu"]');
      await pause(300);
    },
  });
</script>

{#snippet template(args: { width?: number }, context: TabContext)}
  <Sheet width={args.width}><FileTab tab={context.loaded.tab} visible /></Sheet>
{/snippet}

<Story name="In Edit" parameters={{ setup: openSetup(SESSION, 'edit') }} />

<Story name="In Blame" parameters={{ setup: openSetup(SESSION, 'blame') }} />
