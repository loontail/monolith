<script module lang="ts">
  // TabClose: a tab's close mark, for the pointer only (the tab is the one control; Delete closes it).
  // Quiet at rest, muted on a tab under the pointer or on screen, on its own fill under the pointer;
  // with unsaved edits a dot in the cross's place. Drawn here in tabs on the frame, as the strip has
  // them.
  import { defineMeta } from '@storybook/svelte-vite';
  import TabClose from '../../../src/TabClose.svelte';

  const { Story } = defineMeta({
    title: 'Kit/Controls/TabClose',
    component: TabClose,
    parameters: { frame: 'frame' },
    args: { dirty: false, onclose: () => undefined },
    argTypes: { onclose: { control: false } },
  });

  const TABS = [
    { name: 'session.rs', on: true },
    { name: 'At rest', on: false },
    { name: 'Hover', on: false, force: 'hover' },
    { name: 'Pressed', on: false, force: 'hover active' },
    { name: 'Unsaved', on: false, dirty: true },
    { name: 'Unsaved, on screen', on: true, dirty: true },
  ];
</script>

{#snippet tab(name: string, on: boolean, close: import('svelte').Snippet)}
  <span
    role="tab"
    tabindex="-1"
    aria-selected={on}
    aria-label={name}
    aria-keyshortcuts="Delete"
    class="group/tab flex h-control-md items-center gap-2 rounded-md pr-1.5 pl-3 text-label nested-1.5 {on
      ? 'bg-selected text-fg'
      : 'text-muted'}"
  >
    {name}
    {@render close()}
  </span>
{/snippet}

<Story name="Playground">
  {#snippet template(args)}
    <span class="flex items-center gap-1" role="tablist" aria-label="Tabs">
      {#snippet close()}<TabClose {...args} />{/snippet}
      {@render tab('session.rs', true, close)}
    </span>
  {/snippet}
</Story>

<Story name="In tabs" asChild>
  <span class="flex items-center gap-1" role="tablist" aria-label="Tabs">
    {#each TABS as t (t.name)}
      {#snippet close()}<TabClose onclose={() => undefined} dirty={t.dirty} data-force={t.force} />{/snippet}
      {@render tab(t.name, t.on, close)}
    {/each}
  </span>
</Story>
