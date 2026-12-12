<script module lang="ts">
  // What Find in files finds (the app's FindResults, a file and its lines each a FindRow) in the Files
  // panel over the dev mocks of the approved picture: the results, each line's replacement shown with
  // Replace on (a file agents read is held back), the lines around each, nothing found, more than it
  // lists, a search that still runs (until its first answer the tree stays, the field's row saying it
  // searches, with Stop), and a narrow panel.
  import { defineMeta } from '@storybook/svelte-vite';
  import FilesPanel from '$lib/components/files/FilesPanel.svelte';
  import { PANEL, replaceWith, RESULT, search } from './find';
  import { click, find, pause } from './play';
  import Pane from './Pane.svelte';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/FindResults',
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'ref',
      covers: ['$lib/components/files/FindResults.svelte', '$lib/components/files/FindRow.svelte'],
    },
  });
</script>

{#snippet template(args: { width?: number })}
  <Pane width={args.width}>
    <FilesPanel context={{ projectId: 'atlas', chat: null, session: null }} />
  </Pane>
{/snippet}

<Story name="Results" play={() => search('size')} />

<Story
  name="Replace"
  parameters={{ mocks: 'ref,mcp-file' }}
  play={async () => {
    await search('size');
    await replaceWith('dims');
    await click(`${RESULT}[data-row-key^="l:"]`);
    await pause(500);
  }}
/>

<Story
  name="Lines around"
  play={async () => {
    await search('last_size');
    await click(`${PANEL} [data-find-chip="context"]`);
    await pause(900);
  }}
/>

<Story name="Nothing found" play={() => search('nothing like this', `${PANEL} [data-find-none]`)} />

<Story
  name="More than it lists"
  parameters={{ mocks: 'ref,find-many' }}
  play={async () => {
    await search('resize');
    const list = await find(`${PANEL} [data-find-results] [role="tree"]`);
    list.scrollTop = list.scrollHeight;
    await find(`${PANEL} [data-find-note="limit"]`);
    await pause(400);
  }}
/>

<Story
  name="Searching"
  parameters={{ mocks: 'ref,find-slow' }}
  play={async () => {
    await search('unpack', null);
    await find(`${PANEL} [data-find-stop]`);
  }}
/>

<Story name="Narrow" args={{ width: 240 }} play={() => search('size')} />
