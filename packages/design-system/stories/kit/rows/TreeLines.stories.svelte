<script module lang="ts">
  // TreeLines: the lines of one row of a tree of agents. For each level above it that goes on below,
  // a bar; for its own the corner to its mark and, unless it is the last, the bar on. Shown alone in
  // rows of their own (a positioned row, its mark a level on), in every shape a tree has, and in the
  // colour a row sets (`--tree-line`). Each row's mark is drawn as StateMark's dot, in its 16 px box.
  import { defineMeta } from '@storybook/svelte-vite';
  import ItemRow from '../../../src/ItemRow.svelte';
  import TreeLines from '../../../src/TreeLines.svelte';
  import type { TreeLinesProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';
  import Card from './Card.svelte';

  /** A mark's dot, as StateMark draws it. */
  const DOT = {
    done: 'dot-ok',
    needsYou: 'dot-attention',
    failed: 'dot-error',
    idle: 'inset-ring-[1.5px] inset-ring-muted',
  };
  type Dot = keyof typeof DOT;

  /** A tree: each row's level, the bars of the levels above it and whether it is the last of its. */
  const TREE: readonly (TreeLinesProps & { name: string; mark: Dot })[] = [
    { name: 'Explore', mark: 'done', level: 1, bars: [], last: false },
    { name: 'Read the store', mark: 'done', level: 2, bars: [true], last: false },
    { name: 'Read the tests', mark: 'idle', level: 2, bars: [true], last: true },
    { name: 'Plan', mark: 'done', level: 1, bars: [], last: false },
    { name: 'Ask', mark: 'needsYou', level: 2, bars: [true], last: true },
    { name: 'Write', mark: 'idle', level: 1, bars: [], last: true },
    { name: 'Deep', mark: 'failed', level: 2, bars: [false], last: true },
  ];

  const { Story } = defineMeta({
    title: 'Kit/Rows & lists/TreeLines',
    component: TreeLines,
    render: template,
    args: { level: 2, bars: [true], last: false },
    argTypes: {
      level: { control: { type: 'number', min: 1, max: 5 } },
      bars: { control: 'object' },
      last: { control: 'boolean' },
    },
  });
</script>

<!-- A row as KidRow lays one out: positioned, its mark a level of 26 px on from its side. -->
{#snippet line(args: TreeLinesProps, name: string, mark: Dot)}
  <div
    class="relative flex min-h-row-card items-center gap-icon text-row [--row-side:var(--space-card)]"
    style:padding-left="calc(var(--row-side) + {26 * args.level}px)"
  >
    <TreeLines {...args} />
    <span class="inline-grid size-4 shrink-0 place-items-center">
      <span class="block size-2 rounded-full {DOT[mark]}"></span>
    </span>
    <span>{name}</span>
  </div>
{/snippet}

{#snippet template(args: TreeLinesProps)}
  <Card>
    <ItemRow mark="working" title="The row it hangs off" hasKids />
    <div data-attached>{@render line(args, 'This row', 'idle')}</div>
  </Card>
{/snippet}

<!-- The props as the controls set them. -->
<Story name="Playground" />

<!-- A whole tree: every line one unbroken stroke from the parent's mark to its last child. -->
<Story name="A tree" asChild>
  <Card>
    <ItemRow mark="working" title="Review the session store" hasKids />
    <div data-attached class="grid">
      {#each TREE as row (row.name)}{@render line(row, row.name, row.mark)}{/each}
    </div>
  </Card>
</Story>

<!-- The shapes of one row: a middle child, the last, deeper with the levels above going on or not;
     in the line's colour a row sets. -->
<Story name="Shapes" asChild>
  <Rows>
    <Row name="middle">{@render shape({ level: 1, bars: [], last: false })}</Row>
    <Row name="last">{@render shape({ level: 1, bars: [], last: true })}</Row>
    <Row name="level 2, bar">{@render shape({ level: 2, bars: [true], last: false })}</Row>
    <Row name="level 3, last">{@render shape({ level: 3, bars: [true, false], last: true })}</Row>
    <Row name="own colour">
      <div class="[--tree-line:var(--attention-fill)]">
        {@render shape({ level: 2, bars: [true], last: false })}
      </div>
    </Row>
  </Rows>
</Story>

{#snippet shape(args: TreeLinesProps)}
  <Card width={260}>
    <div data-attached>{@render line(args, `Level ${args.level}`, 'done')}</div>
  </Card>
{/snippet}
