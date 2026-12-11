<script module lang="ts">
  // "Save your changes?" (the app's UnsavedDialog): a file's tab with edits that could not save by
  // themselves is closing, over the dev mocks of the approved picture with Save automatically off.
  // A file with edits, and one that changed on disk meanwhile (a conflict).
  import { defineMeta } from '@storybook/svelte-vite';
  import FileTab from '$lib/components/file/FileTab.svelte';
  import UnsavedDialog from '$lib/components/file/UnsavedDialog.svelte';
  import { layout } from '$lib/stores';
  import { find, pause } from './play';
  import Sheet from './Sheet.svelte';
  import { openSetup, typeAtEnd, type TabContext } from './tabs';

  const SESSION = 'atlas/crates/runtime/src/session.rs';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/UnsavedDialog',
    component: UnsavedDialog,
    render: template,
    parameters: { frame: 'bare' },
  });

  /** Edits in the file on screen, then (once the strip `strip` is there, where named) its tab closed. */
  const closeEdited = (strip?: string) => async () => {
    await find('[data-file-tab] .cm-content');
    await typeAtEnd();
    await find(strip ? `[data-file-strip="${strip}"]` : '[data-file-tab]');
    await pause(300);
    layout.close(layout.active.id);
    await find('[data-unsaved]');
    await pause(300);
  };
</script>

{#snippet template(args: { width?: number }, context: TabContext)}
  <Sheet width={args.width}><FileTab tab={context.loaded.tab} visible /></Sheet>
  <UnsavedDialog />
{/snippet}

<Story
  name="One file"
  parameters={{ mocks: 'ref,autosave-off', setup: openSetup(SESSION, 'edit') }}
  play={closeEdited()}
/>

<Story
  name="Changed on disk"
  parameters={{ mocks: 'ref,autosave-off,file-changes', setup: openSetup(SESSION, 'edit') }}
  play={closeEdited('changed')}
/>
