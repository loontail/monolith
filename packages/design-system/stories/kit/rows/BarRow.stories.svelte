<script module lang="ts">
  // BarRow: a name, how much of it is used as a bar, and the number. Plain, opening a page (a chevron
  // at its end), opening its detail under it (lit while open); with where it comes from, without a
  // bar, in the attention tone, with its own tooltip; its states (under the pointer, pressed, the
  // keys' focus), and words that do not fit.
  import { defineMeta } from '@storybook/svelte-vite';
  import BarRow from '../../../src/BarRow.svelte';
  import DetailRow from '../../../src/DetailRow.svelte';
  import type { BarRowProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';
  import Card from './Card.svelte';

  const keep = () => undefined;

  /** The story's own args: the props, and whether it opens. */
  type Args = Omit<BarRowProps, 'onclick'> & { opens: boolean };

  const { Story } = defineMeta({
    title: 'Kit/Rows & lists/BarRow',
    component: BarRow,
    render: template,
    args: { name: 'CLAUDE.md', source: 'project', percent: 34, value: '6.8k', opens: true },
    argTypes: {
      tone: { control: 'inline-radio', options: [undefined, 'muted', 'attention'] },
      percent: { control: { type: 'range', min: 0, max: 100 } },
      expanded: { control: 'select', options: [undefined, false, true] },
      opens: { control: 'boolean', description: 'It has an `onclick`: it opens.' },
      title: { control: 'text' },
    },
  });
</script>

{#snippet template({ opens, ...args }: Args)}
  <Card width={420}><BarRow {...args} onclick={opens ? keep : undefined} /></Card>
{/snippet}

<!-- The props as the controls set them. -->
<Story name="Playground" />

<!-- What a context's memory is made of: plain rows, a source, no bar, the attention tone. -->
<Story name="Kinds" asChild>
  <Card width={420}>
    <BarRow name="System prompt" percent={12} value="2.4k" />
    <BarRow name="CLAUDE.md" source="project" percent={34} value="6.8k" />
    <BarRow name="review" source="plugin issue-kit" percent={8} value="1.6k" />
    <BarRow name="Messages" percent={92} value="18.4k" tone="attention" />
    <BarRow name="Free" percent={null} value="170.8k" />
    <BarRow name="Nothing" percent={0} value="0" />
  </Card>
</Story>

<!-- One that opens a page, and one that opens its detail under it, at rest and open. -->
<Story name="Opens" asChild>
  <Rows>
    <Row name="a page">
      <Card width={420}>
        <BarRow name="Memory files" percent={34} value="6.8k" onclick={keep} />
        <BarRow name="Tools" percent={21} value="4.2k" onclick={keep} title="Built-in and from servers" />
      </Card>
    </Row>
    <Row name="its detail">
      <Card width={420}>
        <BarRow name="Messages" percent={64} value="12.8k" onclick={keep} expanded={false} />
        <BarRow name="Tools" percent={21} value="4.2k" onclick={keep} expanded />
        <DetailRow>Read 14 · Bash 9 · Edit 4</DetailRow>
      </Card>
    </Row>
  </Rows>
</Story>

<!-- Each state of one that opens. -->
<Story name="States" asChild>
  <Card width={420}>
    <BarRow name="Rest" percent={40} value="8k" onclick={keep} />
    <BarRow name="Hover" percent={40} value="8k" onclick={keep} data-force="hover" />
    <BarRow name="Pressed" percent={40} value="8k" onclick={keep} data-force="hover active" />
    <BarRow name="Keys' focus" percent={40} value="8k" onclick={keep} data-force="focus-visible" />
    <BarRow name="Open" percent={40} value="8k" onclick={keep} expanded />
  </Card>
</Story>

<!-- The source gives way before the name; the number stays whole. -->
<Story name="Long words" asChild>
  <Card width={300}>
    <BarRow
      name="A memory file with a long name"
      source="plugin issue-kit of the team"
      percent={34}
      value="6.8k"
    />
    <BarRow
      name="docs/architecture/CLAUDE.md"
      source="project"
      percent={88}
      value="1,204.6k"
      onclick={keep}
    />
  </Card>
</Story>
