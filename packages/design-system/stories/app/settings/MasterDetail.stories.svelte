<script module lang="ts">
  // A Settings page that is a list and the thing chosen in it (the app's MasterDetail, as AI
  // accounts, Git profiles and Projects are), with the chosen thing's head (the app's DetailHead):
  // its picture, its name that renames in place, what it is, a menu. Drawn with the app's own test
  // page of things: the list beside the page, as one row over it where the window is narrow, read
  // for a while, not read, and empty.
  import { defineMeta } from '@storybook/svelte-vite';
  import MasterDetail from '$lib/components/settings/MasterDetail.svelte';
  import Things from '$lib/components/settings/fixtures/Things.svelte';
  import Pane from './Pane.svelte';
  import { pressOn } from './press';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/MasterDetail',
    component: MasterDetail,
    parameters: {
      frame: 'frame',
      mocks: 'ref',
      start: false,
      covers: ['$lib/components/settings/DetailHead.svelte'],
    },
  });

  const things = [
    { id: 'alpha', name: 'Alpha' },
    { id: 'beta', name: 'Beta' },
    { id: 'long', name: 'A thing whose name is far longer than the list is wide' },
  ];
  const log = () => {};
</script>

<Story name="List and page" asChild><Pane><Things {log} {things} /></Pane></Story>
<Story name="Narrow: the list as a row" asChild><Pane narrow><Things {log} {things} /></Pane></Story>
<Story name="Narrow, the list open" asChild play={pressOn('[data-master] button')}>
  <Pane narrow><Things {log} {things} /></Pane>
</Story>
<Story
  name="Renaming"
  asChild
  play={pressOn('[data-detail-head] button[aria-label="More"]', '[data-overlay="menu"] [role="menuitem"]')}
>
  <Pane><Things {log} {things} /></Pane>
</Story>
<Story name="Its menu" asChild play={pressOn('[data-detail-head] button[aria-label="More"]')}>
  <Pane><Things {log} {things} /></Pane>
</Story>
<Story name="Read for a while" asChild><Pane><Things {log} things={[]} loading /></Pane></Story>
<Story name="Not read" asChild>
  <Pane><Things {log} things={[]} failed="The database is locked by another program" /></Pane>
</Story>
<Story name="Empty" asChild><Pane><Things {log} things={[]} /></Pane></Story>
