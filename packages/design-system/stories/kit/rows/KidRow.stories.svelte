<script module lang="ts">
  // KidRow: a row that hangs off the one above it (a sub-agent), its mark a level on, the tree's lines
  // to it. Every mark, the levels, one with kids of its own, its states (under the pointer, pressed,
  // the keys' focus, chosen, off), a title as a snippet, and words that do not fit.
  import { defineMeta } from '@storybook/svelte-vite';
  import ItemRow from '../../../src/ItemRow.svelte';
  import KidList from '../../../src/KidList.svelte';
  import KidRow from '../../../src/KidRow.svelte';
  import type { KidRowProps, MarkState } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';
  import Card from './Card.svelte';

  const MARKS = [
    'working',
    'needsYou',
    'result',
    'done',
    'failed',
    'stopped',
    'available',
    'off',
    'none',
  ] as const satisfies readonly MarkState[];
  const keep = () => undefined;

  const { Story } = defineMeta({
    title: 'Kit/Rows & lists/KidRow',
    component: KidRow,
    render: template,
    args: { mark: 'working', title: 'Read the tests', value: '41s', level: 1, bars: [], last: true },
    argTypes: {
      mark: { control: 'select', options: MARKS },
      level: { control: { type: 'number', min: 1, max: 4 } },
      bars: { control: 'object' },
      title: { control: 'text' },
      onclick: { control: false },
    },
  });
</script>

{#snippet template(args: KidRowProps)}
  <Card>
    <ItemRow mark="working" title="Review the session store" value="3m 10s" hasKids />
    <KidList><KidRow {...args} /></KidList>
  </Card>
{/snippet}

<!-- The props as the controls set them. -->
<Story name="Playground" />

<!-- Kids of kids: the levels, the bars of the levels that go on, the last of each. -->
<Story name="Levels" asChild>
  <Card>
    <ItemRow mark="working" title="Review the session store" value="3m 10s" hasKids />
    <KidList>
      <KidRow mark="done" title="Explore" value="1m 02s" level={1} hasKids />
      <KidRow mark="done" title="Read the store" value="22s" level={2} bars={[true]} />
      <KidRow mark="working" title="Read the tests" value="41s" level={2} bars={[true]} last hasKids />
      <KidRow mark="working" title="Run one" value="8s" level={3} bars={[true, false]} last />
      <KidRow mark="needsYou" title="Plan" value="12s" level={1} last />
    </KidList>
  </Card>
</Story>

<!-- Every mark. -->
<Story name="Marks" asChild>
  <Card>
    <ItemRow mark="working" title="Workflow" value="5m" hasKids />
    <KidList>
      {#each MARKS as mark, i (mark)}
        <KidRow {mark} title="Kid {mark}" value="{i + 1}s" last={i === MARKS.length - 1} />
      {/each}
    </KidList>
  </Card>
</Story>

<!-- A kid that opens: each state of it. -->
<Story name="States" asChild>
  <Card>
    <ItemRow mark="working" title="Workflow" value="5m" hasKids />
    <KidList>
      <KidRow mark="done" title="Rest" value="1s" onclick={keep} />
      <KidRow mark="done" title="Hover" value="1s" onclick={keep} data-force="hover" />
      <KidRow mark="done" title="Pressed" value="1s" onclick={keep} data-force="hover active" />
      <KidRow mark="done" title="Keys' focus" value="1s" onclick={keep} data-force="focus-visible" />
      <KidRow mark="done" title="Chosen" value="1s" onclick={keep} selected />
      <KidRow mark="done" title="Off" value="1s" onclick={keep} disabled last />
    </KidList>
  </Card>
</Story>

<!-- Its title as a snippet, and words that do not fit. -->
<Story name="Long words" asChild>
  <Rows>
    <Row name="snippet">
      <Card>
        <ItemRow mark="working" title="Workflow" hasKids />
        <KidList>
          <KidRow mark="working" last>
            {#snippet title()}<span class="mono">cargo test</span>
              <span class="text-muted">in runtime</span>{/snippet}
          </KidRow>
        </KidList>
      </Card>
    </Row>
    <Row name="240 px">
      <Card width={240}>
        <ItemRow mark="working" title="Review the session store and the writer" hasKids />
        <KidList>
          <KidRow mark="done" title="Read every test of the transcript writer" value="1m 12s" hasKids />
          <KidRow
            mark="working"
            title="Run the slow tests of the runtime crate"
            value="12m 41s"
            level={2}
            bars={[false]}
            last
          />
        </KidList>
      </Card>
    </Row>
  </Rows>
</Story>
