<script module lang="ts">
  // Plate: a soft plate of the rail under the composer, a setting that opens its menu ("Opus 5.5 ·
  // Extra high · Ultracode", "Ask first"). Its details after dots; the dot of a change that applies
  // with the next message (`later`); the shield of a setting that never asks (`attention`); the
  // chevron, its spinner while it runs; its states; details that give way first in a narrow rail.
  import { defineMeta } from '@storybook/svelte-vite';
  import Plate from '../../../src/Plate.svelte';
  import type { PlateProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  type Args = Omit<PlateProps, 'children'> & { label: string };

  const { Story } = defineMeta({
    title: 'Kit/Containers & feedback/Plate',
    component: Plate,
    render: template,
    args: {
      label: 'Opus 5.5',
      detail: ['Extra high', 'Ultracode'],
      chevron: true,
      later: false,
      busy: false,
    },
    argTypes: {
      label: { control: 'text', description: 'The words (the `children` snippet).' },
      detail: { control: 'object' },
      tone: { control: 'select', options: [undefined, 'attention'] },
      why: { control: 'text' },
      ref: { control: false },
      cut: { control: false },
    },
  });
</script>

{#snippet template({ label, ...args }: Args)}
  <Plate {...args}>{label}</Plate>
{/snippet}

<Story name="Playground" />

<Story name="Bypass" args={{ label: 'Bypass', tone: 'attention', detail: undefined }} />

<Story name="Applies later" args={{ label: 'Sonnet 5', detail: 'High', later: true }} />

<Story name="Running" args={{ busy: true }} />

<!-- The rail under the composer, as a chat has it. -->
<Story name="In the rail" asChild>
  <div class="flex items-center gap-1.5">
    <Plate chevron detail={['Extra high', 'Ultracode']}>Opus 5.5</Plate>
    <Plate chevron>Ask first</Plate>
    <Plate chevron tone="attention">Bypass</Plate>
    <Plate chevron later detail="High">Sonnet 5</Plate>
  </div>
</Story>

<Story name="States" asChild>
  <Rows>
    {#each [['plain', {}], ['attention', { tone: 'attention' }]] as const as [name, extra] (name)}
      <Row {name}>
        <Plate chevron detail="High" {...extra}>Rest</Plate>
        <Plate chevron detail="High" {...extra} data-force="hover">Hover</Plate>
        <Plate chevron detail="High" {...extra} data-force="hover active">Pressed</Plate>
        <Plate chevron detail="High" {...extra} data-force="focus-visible">Focus</Plate>
        <Plate chevron detail="High" {...extra} aria-expanded="true">Open</Plate>
        <Plate chevron detail="High" {...extra} disabled>Off</Plate>
        <Plate chevron detail="High" {...extra} why="Set by your organization">Why</Plate>
        <Plate chevron detail="High" {...extra} busy>Busy</Plate>
      </Row>
    {/each}
  </Rows>
</Story>

<!-- The details give way first, each cut with its ellipsis against its words, then the name. -->
<Story name="Narrow rail" asChild>
  <Rows>
    {#each [360, 240, 160, 100] as width (width)}
      <Row name="{width} px">
        <span class="flex min-w-0 border-r border-dashed border-line" style:width="{width}px">
          <Plate chevron detail={['Extra high', 'Ultracode']} class="shrink">Opus 5.5 with a long name</Plate>
        </span>
      </Row>
    {/each}
  </Rows>
</Story>
