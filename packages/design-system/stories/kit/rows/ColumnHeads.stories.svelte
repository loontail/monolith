<script module lang="ts">
  // ColumnHeads: the head of a table whose columns are resized. The names, and between two columns an
  // edge that is dragged (or moved with the arrows; a double click forgets the drag). Plain (a line
  // under it, the edge's line only under the pointer) and `ruled` (lines along its top and foot, a
  // rule after every column but the last, carried on down the rows). More in a head (`cell`: the
  // sort's arrow), an edge under the pointer and with the keys on it, and a table too narrow for every
  // column: one leaves (`from`), the others give way.
  import { defineMeta } from '@storybook/svelte-vite';
  import ColumnHeads from '../../../src/ColumnHeads.svelte';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';
  import { columnsOf } from './columns';
  import Table from './Table.svelte';

  const { Story } = defineMeta({
    title: 'Kit/Rows & lists/ColumnHeads',
    component: ColumnHeads,
    argTypes: { columns: { control: false }, heads: { control: 'object' }, cell: { control: false } },
  });
</script>

<!-- Plain: a line under it. Drag an edge, or Tab to it and use the arrows; a double click forgets. -->
<Story name="Plain" asChild><Table columns={columnsOf('plain')} width={720} /></Story>

<!-- Ruled: lines along its top and foot, a rule after every column but the last, down the rows. -->
<Story name="Ruled" asChild><Table columns={columnsOf('ruled')} width={720} ruled /></Story>

<!-- An edge under the pointer, and with the keys on it, plain and ruled. -->
<Story name="Edge states" asChild>
  <Rows>
    {#each ['hover', 'focus-visible'] as force (force)}
      {#each [false, true] as ruled (ruled)}
        <Row name="{force}{ruled ? ', ruled' : ''}">
          <div data-force={force} data-force-on="[data-column-resize='refs']">
            <Table columns={columnsOf(`${force}-${ruled}`)} width={640} {ruled} />
          </div>
        </Row>
      {/each}
    {/each}
  </Rows>
</Story>

<!-- Too narrow for every column: Author leaves under 520 px, the message keeps its least, the others
     give way in their order. -->
<Story name="Narrow" asChild>
  <Rows>
    <Row name="440 px"><Table columns={columnsOf('narrow')} width={440} ruled /></Row>
    <Row name="340 px"><Table columns={columnsOf('narrower')} width={340} ruled /></Row>
  </Rows>
</Story>
