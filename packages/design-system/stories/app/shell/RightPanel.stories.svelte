<script module lang="ts">
  // The right column (the app's RightPanel): an island beside the tab's own, on the panel its button
  // in the title bar lit (Agents, Changes, Files, Context), or Git's Commit details; where the window
  // is short of room it floats over the view with its shadow. Its edge (and every part's whose width
  // the window keeps, PaneEdge) drags its width.
  import { defineMeta } from '@storybook/svelte-vite';
  import PaneEdge from '$lib/components/shell/PaneEdge.svelte';
  import RightPanel from '$lib/components/shell/RightPanel.svelte';
  import { asInWindow } from './window';

  const { Story } = defineMeta({
    title: 'App/Shell/RightPanel',
    component: RightPanel,
    args: { floating: false },
    parameters: { frame: 'frame', setup: asInWindow() },
  });
</script>

{#snippet column(args: { floating?: boolean })}
  <div class="relative flex h-[700px] justify-end"><RightPanel {...args} /></div>
{/snippet}

<Story name="Files" parameters={{ mocks: 'ref,open:working,column:files,panel:files' }} template={column} />

<Story
  name="Changes"
  parameters={{ mocks: 'ref,open:working,column:changes,panel:changes' }}
  template={column}
/>

<Story
  name="Agents"
  parameters={{ mocks: 'ref,open:working,column:agents,panel:agents' }}
  template={column}
/>

<Story
  name="Context"
  parameters={{ mocks: 'demo,ext,open:m1,column:context,panel:context=loaded' }}
  template={column}
/>

<Story
  name="Floating over the view"
  args={{ floating: true }}
  parameters={{ mocks: 'ref,open:working,column:files,panel:files' }}
  template={column}
/>

<Story name="Pane edges" parameters={{ frame: 'island', mocks: 'ref' }}>
  {#snippet template()}
    <div class="flex h-[240px] rounded-lg border border-line">
      <div class="w-[216px] p-3 text-label text-muted">Settings’ menu</div>
      <PaneEdge id="settingsMenu" label="Width of the menu" />
      <div class="flex-1 p-3 text-label text-muted">The page</div>
      <PaneEdge id="previewSide" label="Width of the outline" pane="after" />
      <div class="w-[220px] p-3 text-label text-muted">An outline</div>
    </div>
  {/snippet}
</Story>

<Story
  name="A pane edge by the keys"
  parameters={{ frame: 'island', mocks: 'ref', pseudo: { 'focus-visible': '[data-pane-edge]' } }}
>
  {#snippet template()}
    <div class="flex h-[240px] rounded-lg border border-line">
      <div class="w-[216px] p-3 text-label text-muted">Settings’ menu</div>
      <PaneEdge id="settingsMenu" label="Width of the menu" />
      <div class="flex-1 p-3 text-label text-muted">The page</div>
    </div>
  {/snippet}
</Story>
