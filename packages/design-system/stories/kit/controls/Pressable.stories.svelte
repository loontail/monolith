<script module lang="ts">
  // Pressable: the button every pressed control is made of, without a look of its own: the focus
  // ring, `why`, `busy`, one press for a held key, and the disabled look. An area builds its own
  // shapes from it (a Git tool, a window tab); here a tool of an area and tabs in a box that clips
  // (`inset`: the ring inside).
  import { defineMeta } from '@storybook/svelte-vite';
  import { ArrowLeft, Ellipsis } from '../../../src/icons';
  import Pressable from '../../../src/Pressable.svelte';
  import Spinner from '../../../src/Spinner.svelte';
  import type { PressableProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const TOOL =
    'grid min-w-12 justify-items-center gap-1 rounded-sm px-2 py-1.5 text-caption text-muted over:bg-hover over:text-fg';

  const { Story } = defineMeta({
    title: 'Kit/Controls/Pressable',
    component: Pressable,
    render: template,
    args: { label: 'Undo' } as PressableProps & { label: string },
    argTypes: { why: { control: 'text' }, ref: { control: false } },
  });
</script>

{#snippet template({ label, ...args }: PressableProps & { label: string })}
  <Pressable {...args} class={TOOL}><ArrowLeft size={16} />{label}</Pressable>
{/snippet}

<Story name="Playground" />

<Story name="Shapes and states" asChild>
  <Rows>
    <Row name="a tool">
      <span class="flex items-center p-1 surface-ground">
        <Pressable class={TOOL}><ArrowLeft size={16} />Undo</Pressable>
        <Pressable class={TOOL} data-force="hover"><ArrowLeft size={16} />Hover</Pressable>
        <Pressable class={TOOL} data-force="focus-visible"><ArrowLeft size={16} />Focus</Pressable>
        <Pressable class={TOOL} why="Nothing to redo"><Ellipsis size={16} />Redo</Pressable>
        <Pressable class={TOOL} busy><Spinner size={16} />Fetch</Pressable>
        <Pressable class={TOOL} disabled><ArrowLeft size={16} />Off</Pressable>
      </span>
    </Row>
    <Row name="inset, pressed">
      <span class="flex overflow-hidden rounded-md border border-line">
        {#each [{ name: 'Rest' }, { name: 'On', on: true }, { name: 'Focus', force: 'focus-visible' }] as tab (tab.name)}
          <Pressable
            inset
            pressed={tab.on ?? false}
            class="px-3 py-1.5 text-label text-muted over:bg-hover over:text-fg aria-pressed:bg-selected aria-pressed:text-fg"
            data-force={tab.force}
          >
            {tab.name}
          </Pressable>
        {/each}
      </span>
    </Row>
  </Rows>
</Story>

<Story name="Off with a reason" args={{ label: 'Redo', why: 'Nothing to redo' }} />
