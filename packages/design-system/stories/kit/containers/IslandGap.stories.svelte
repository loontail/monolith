<script module lang="ts">
  // IslandGap: the frame between two islands, 8 px with nothing drawn in it; the edge of the island
  // it sizes, dragged anywhere in it, moved with the arrows, put back with a double click. Under the
  // pointer or the keys its line shows in its middle.
  import { defineMeta } from '@storybook/svelte-vite';
  import Bar from '../../../src/Bar.svelte';
  import Island from '../../../src/Island.svelte';
  import IslandGap from '../../../src/IslandGap.svelte';
  import type { IslandGapProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  type Args = Omit<IslandGapProps, 'value'>;

  /** The width of the island the gap sizes: the story's own, for the page. */
  const sizes = $state({ panel: 392 });

  const { Story } = defineMeta({
    title: 'Kit/Containers & feedback/IslandGap',
    component: IslandGap,
    render: template,
    args: { axis: 'x', reverse: true, min: 280, max: 560, default: 392, label: 'Width of the panel' },
    argTypes: {
      axis: { control: false },
      onchange: { control: false },
      onkeydown: { control: false },
    },
    parameters: { frame: 'frame' },
  });
</script>

<!-- The view's island and the right panel's, the gap between them sizing the panel. -->
{#snippet template(args: Args)}
  <div class="flex h-[360px] w-[1000px]">
    <Island main class="min-w-0 flex-1">
      <div data-pane><Bar inset="chat" title="Fix flaky migration" /></div>
      <p class="p-6 text-muted">The view</p>
    </Island>
    <IslandGap {...args} value={sizes.panel} onchange={(width) => (sizes.panel = width)} />
    <Island class="shrink-0" style="width: {sizes.panel}px">
      <div data-pane><Bar inset="panel" title="Changes" /></div>
      <p class="p-4 text-muted">{sizes.panel} px</p>
    </Island>
  </div>
{/snippet}

<Story name="Playground" />

<!-- At rest, under the pointer, with the keys on it, dragged. -->
<Story name="States" asChild>
  <Rows>
    {#each [['rest', ''], ['hover', 'hover'], ['focus', 'focus-visible'], ['dragging', '']] as const as [name, force] (name)}
      <Row {name}>
        <div class="flex h-24 w-[400px]" data-force={force || undefined} data-force-on="[role=separator]">
          <Island class="flex-1"><span class="p-3 text-muted">One</span></Island>
          <IslandGap
            axis="x"
            value={200}
            min={100}
            max={300}
            default={200}
            label="Width"
            data-dragging={name === 'dragging' ? '' : undefined}
          />
          <Island class="flex-1"><span class="p-3 text-muted">Two</span></Island>
        </div>
      </Row>
    {/each}
  </Rows>
</Story>
