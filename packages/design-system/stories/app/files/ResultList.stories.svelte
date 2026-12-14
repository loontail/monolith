<script module lang="ts">
  // A list in place of the tree in the Files panel (the app's ResultList): the project's Problems from
  // its language server, over the dev mocks of the approved picture with a Rust file open
  // (`lang-problems`); none where the server reports none.
  import { defineMeta } from '@storybook/svelte-vite';
  import FilesPanel from '$lib/components/files/FilesPanel.svelte';
  import { filesPanel } from '$lib/workspace/filesPanel.svelte';
  import { find, pause } from './play';
  import FileTab from '$lib/components/file/FileTab.svelte';
  import Sheet from './Sheet.svelte';
  import { openSetup, type TabContext } from './tabs';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/ResultList',
    render: template,
    parameters: {
      frame: 'bare',
      setup: openSetup('atlas/crates/runtime/src/session.rs', 'edit', () => filesPanel.show('problems')),
      covers: ['$lib/components/files/ResultList.svelte'],
    },
  });
</script>

<!-- The file beside the panel, as the window has them: its server reports what it finds. -->
{#snippet template(args: { width?: number }, context: TabContext)}
  <Sheet width={args.width}>
    <FileTab tab={context.loaded.tab} visible />
    {#snippet beside()}
      <FilesPanel context={{ projectId: 'atlas', chat: null, session: null }} />
    {/snippet}
  </Sheet>
{/snippet}

<Story
  name="Problems"
  parameters={{ mocks: 'ref,lang-problems' }}
  play={async () => {
    await find('[data-files-panel] [data-problems] [data-problem]');
    await pause(400);
  }}
/>

<Story name="No problems" parameters={{ mocks: 'ref' }} play={() => pause(900)} />
