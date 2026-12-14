<script module lang="ts">
  // The field of Find in files at the top of the Files panel (the app's FindField) over the dev mocks
  // of the approved picture: at rest, with a search and its switches, Replace on, the filters
  // (files to include and to leave out), a regular expression that does not read, and the last
  // searches of the project under it (RecentSearches).
  import { defineMeta } from '@storybook/svelte-vite';
  import FilesPanel from '$lib/components/files/FilesPanel.svelte';
  import { PANEL, QUERY, regex, replaceWith, RESULT, search } from './find';
  import { click, find, keys, pause, type } from './play';
  import Pane from './Pane.svelte';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/FindField',
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'ref',
      covers: ['$lib/components/files/FindField.svelte', '$lib/components/files/RecentSearches.svelte'],
    },
  });
</script>

{#snippet template(args: { width?: number })}
  <Pane width={args.width}>
    <FilesPanel context={{ projectId: 'atlas', chat: null, session: null }} />
  </Pane>
{/snippet}

<Story name="At rest" />

<Story name="A search" play={() => search('size')} />

<Story
  name="Replace on"
  play={async () => {
    await search('size');
    await replaceWith('dims');
  }}
/>

<Story
  name="Filters"
  play={async () => {
    await search('size');
    await click(`${PANEL} [data-find-chip="filter"]`);
    await type(`${PANEL} input[data-find-include]`, 'crates/runtime/**');
    await pause(900);
  }}
/>

<Story
  name="A regular expression that does not read"
  play={async () => {
    await regex();
    await keys('size_for({Enter}');
    await pause(600);
  }}
/>

<Story
  name="Recent searches"
  play={async () => {
    await search('size');
    await click(`${RESULT}[data-row-key^="l:"]`);
    const field = await find<HTMLInputElement>(QUERY);
    await click(field);
    await keys('{Control>}a{/Control}{Backspace}');
    await pause(300);
    await keys('{ArrowDown}');
    await pause(500);
  }}
/>

<Story name="Narrow" args={{ width: 240 }} play={() => search('size')} />
