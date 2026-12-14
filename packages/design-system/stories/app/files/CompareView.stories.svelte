<script module lang="ts">
  // Compare (the app's CompareView): the file as it is on disk beside the text with its edits, as the
  // strip of a file that changed on disk under edits opens it, over the dev mocks of the approved
  // picture with `file-changes` (the file changes on disk as it is edited) and Save automatically off.
  import { defineMeta } from '@storybook/svelte-vite';
  import FileTab from '$lib/components/file/FileTab.svelte';
  import { click, find, pause } from './play';
  import Sheet from './Sheet.svelte';
  import { openSetup, typeAtEnd, type TabContext } from './tabs';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/CompareView',
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'ref,file-changes,autosave-off',
      setup: openSetup('atlas/crates/runtime/src/session.rs', 'edit'),
      covers: ['$lib/components/file/CompareView.svelte'],
    },
    play: async () => {
      await typeAtEnd();
      await find('[data-file-strip="changed"]');
      await click('[data-strip-do="compare"]');
      await find('[data-compare-view] .cm-mergeViewEditor');
      await pause(500);
    },
  });
</script>

{#snippet template(args: { width?: number }, context: TabContext)}
  <Sheet width={args.width}><FileTab tab={context.loaded.tab} visible /></Sheet>
{/snippet}

<Story name="Disk and edits" />

<Story name="Narrow" args={{ width: 520 }} />
