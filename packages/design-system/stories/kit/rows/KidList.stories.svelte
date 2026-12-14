<script module lang="ts">
  // KidList: the rows that hang off the row above, with no line between them and it, a little room
  // under the last. Shown under an agent's row in a card, between other rows, and empty.
  import { defineMeta } from '@storybook/svelte-vite';
  import ItemRow from '../../../src/ItemRow.svelte';
  import KidList from '../../../src/KidList.svelte';
  import KidRow from '../../../src/KidRow.svelte';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';
  import Card from './Card.svelte';

  const { Story } = defineMeta({
    title: 'Kit/Rows & lists/KidList',
    component: KidList,
  });
</script>

<!-- Between two rows of a card: lines between the cards' rows, none over the kids. -->
<Story name="In a card" asChild>
  <Card>
    <ItemRow mark="done" title="Explore the tree" value="48s" />
    <ItemRow mark="working" title="Review the session store" value="3m 10s" hasKids />
    <KidList>
      <KidRow mark="done" title="Read the store" value="22s" />
      <KidRow mark="working" title="Read the tests" value="41s" last />
    </KidList>
    <ItemRow mark="needsYou" title="Rename the store" value="12s" />
  </Card>
</Story>

<!-- One kid, many kids, and none (the row has no line down then). -->
<Story name="Sizes" asChild>
  <Rows>
    <Row name="one">
      <Card>
        <ItemRow mark="working" title="Agent" hasKids />
        <KidList><KidRow mark="working" title="Only kid" last /></KidList>
      </Card>
    </Row>
    <Row name="many">
      <Card>
        <ItemRow mark="working" title="Agent" hasKids />
        <KidList>
          {#each Array.from({ length: 8 }, (_, i) => i) as i (i)}
            <KidRow mark={i < 5 ? 'done' : 'working'} title="Kid {i + 1}" value="{i + 2}s" last={i === 7} />
          {/each}
        </KidList>
      </Card>
    </Row>
    <Row name="none">
      <Card>
        <ItemRow mark="done" title="Agent without kids" />
      </Card>
    </Row>
  </Rows>
</Story>
