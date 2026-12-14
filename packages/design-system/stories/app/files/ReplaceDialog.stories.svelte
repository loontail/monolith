<script module lang="ts">
  // The question before Replace all of Find in files (the app's ReplaceDialog) over the dev mocks of
  // the approved picture: the files it changes with each one's first new line, and with a regular
  // expression a line that starts further in, which leads with "…".
  import { defineMeta } from '@storybook/svelte-vite';
  import FilesPanel from '$lib/components/files/FilesPanel.svelte';
  import { PANEL, regex, replaceWith, search } from './find';
  import { click, find, pause } from './play';
  import Pane from './Pane.svelte';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/ReplaceDialog',
    render: template,
    parameters: { frame: 'bare', mocks: 'ref', covers: ['$lib/components/files/ReplaceDialog.svelte'] },
  });

  /** Replace all asked for, and its question on screen. */
  const replaceAll = async () => {
    await click(`${PANEL} [data-find-replace-all]`);
    await find('[data-replace-dialog]');
    await pause(600);
  };
</script>

{#snippet template()}
  <Pane><FilesPanel context={{ projectId: 'atlas', chat: null, session: null }} /></Pane>
{/snippet}

<Story
  name="Replace all"
  play={async () => {
    await search('size');
    await replaceWith('dims');
    await replaceAll();
  }}
/>

<Story
  name="With a regular expression"
  play={async () => {
    await regex();
    await search('last_size\\.load');
    await replaceWith('size_now');
    await replaceAll();
  }}
/>
