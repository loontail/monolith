<script module lang="ts">
  // A project's Git tab (the app's GitTab): the toolbar, the graph with its rows, lanes and refs,
  // over the dev mocks of the approved picture (the project atlas). The tab is opened in `setup`,
  // once the mocks and the window's start are in.
  import { defineMeta } from '@storybook/svelte-vite';
  import GitTab from '$lib/components/git/GitTab.svelte';
  import { layout } from '$lib/stores';

  const { Story } = defineMeta({
    title: 'App/Git/GitTab',
    component: GitTab,
    parameters: {
      frame: 'bare',
      mocks: 'ref',
      setup: () => {
        layout.openGit('atlas');
        return { tab: layout.active };
      },
    },
  });
</script>

<Story name="The graph">
  <!-- What `setup` returned is the context's `loaded`. -->
  {#snippet template(args, context)}
    <div class="flex h-screen flex-col surface-window p-2">
      <div class="relative flex min-h-0 flex-1 flex-col overflow-hidden surface-sheet" data-island>
        <GitTab {...args} tab={context.loaded.tab} visible />
      </div>
    </div>
  {/snippet}
</Story>
