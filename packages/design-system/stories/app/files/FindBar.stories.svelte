<script module lang="ts">
  // The find bar of a file's text (the app's FindBar), as Ctrl+F and Ctrl+H open it over the editor,
  // over the dev mocks of the approved picture: what is found and where it is ("2 of 9"), the
  // switches, Replace, and words found nowhere.
  import { defineMeta } from '@storybook/svelte-vite';
  import FileTab from '$lib/components/file/FileTab.svelte';
  import { click, find, keys, pause } from './play';
  import Sheet from './Sheet.svelte';
  import { openSetup, type TabContext } from './tabs';

  const SESSION = 'atlas/crates/runtime/src/session.rs';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/FindBar',
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'ref',
      setup: openSetup(SESSION, 'edit'),
      covers: ['$lib/components/file/FindBar.svelte'],
    },
  });

  /** The find bar opened by `key` (`f` or `h`), `words` typed into it, then Enter `enters` times. */
  const findIn =
    (key: 'f' | 'h', words: string, enters = 0) =>
    async () => {
      await click('[data-file-tab] .cm-content');
      await keys(`{Control>}${key}{/Control}`);
      await find('[data-find-bar] input');
      if (words) await keys(words);
      for (let i = 0; i < enters; i++) await keys('{Enter}');
      await pause(400);
    };
</script>

{#snippet template(args: { width?: number }, context: TabContext)}
  <Sheet width={args.width}><FileTab tab={context.loaded.tab} visible /></Sheet>
{/snippet}

<Story name="Find" play={findIn('f', 'size', 2)} />

<Story name="Find and replace" play={findIn('h', 'size', 1)} />

<Story name="Nothing found" play={findIn('f', 'no such words')} />

<Story name="Narrow" args={{ width: 420 }} play={findIn('h', 'size', 1)} />
