<script module lang="ts">
  // RowFrame: the element of a row, a button when it does something (`onclick`), else plain. Every
  // row of a card is drawn in one: shown here with plain words inside, as a button in each state (at
  // rest, under the pointer, pressed, the keys' focus, chosen, off, off with a reason, running) and
  // as plain, chosen and off.
  import { defineMeta } from '@storybook/svelte-vite';
  import RowFrame from '../../../src/RowFrame.svelte';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';
  import Card from './Card.svelte';

  const keep = () => undefined;
  /** Its inside, as an ItemRow lays it. */
  const INSIDE = 'flex min-h-row-card items-center gap-icon px-card';

  interface Args {
    label: string;
    pressable: boolean;
    selected?: boolean;
    disabled?: boolean;
    why?: string;
    busy?: boolean;
  }

  const { Story } = defineMeta({
    title: 'Kit/Rows & lists/RowFrame',
    component: RowFrame,
    render: template,
    args: { label: 'A row', pressable: true, selected: false, disabled: false, busy: false },
    argTypes: {
      label: { control: 'text', description: 'The words inside (the `children` snippet).' },
      pressable: { control: 'boolean', description: 'It has an `onclick`: a button.' },
      why: { control: 'text' },
    },
  });
</script>

{#snippet template({ label, pressable, ...args }: Args)}
  <Card>
    <RowFrame {...args} onclick={pressable ? keep : undefined} class={INSIDE}>{label}</RowFrame>
  </Card>
{/snippet}

<!-- The props as the controls set them. -->
<Story name="Playground" />

<Story name="States" asChild>
  <Rows>
    <Row name="button">
      <Card>
        <RowFrame class={INSIDE} onclick={keep}>Rest</RowFrame>
        <RowFrame class={INSIDE} onclick={keep} data-force="hover">Hover</RowFrame>
        <RowFrame class={INSIDE} onclick={keep} data-force="hover active">Pressed</RowFrame>
        <RowFrame class={INSIDE} onclick={keep} data-force="focus-visible">Keys' focus</RowFrame>
        <RowFrame class={INSIDE} onclick={keep} selected>Chosen</RowFrame>
        <RowFrame class={INSIDE} onclick={keep} selected data-force="hover">Chosen, hover</RowFrame>
        <RowFrame class={INSIDE} onclick={keep} disabled>Off</RowFrame>
        <RowFrame class={INSIDE} onclick={keep} why="Not now">Off with a reason</RowFrame>
        <RowFrame class={INSIDE} onclick={keep} busy>Running</RowFrame>
      </Card>
    </Row>
    <Row name="plain">
      <Card>
        <RowFrame class={INSIDE}>Rest</RowFrame>
        <RowFrame class={INSIDE} selected>Chosen</RowFrame>
        <RowFrame class={INSIDE} disabled>Off</RowFrame>
      </Card>
    </Row>
  </Rows>
</Story>
