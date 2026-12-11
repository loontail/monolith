<script module lang="ts">
  // Segmented: two to four choices as one control, the chosen one a plate that slides to it. Two
  // sizes, icons alone (`icons`, the words as tooltips), off as a whole or one choice with its reason.
  import { defineMeta } from '@storybook/svelte-vite';
  import { Columns2, List } from '../../../src/icons';
  import Segmented from '../../../src/Segmented.svelte';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const SIZES = [
    { value: 'small', label: 'Small' },
    { value: 'normal', label: 'Normal' },
    { value: 'large', label: 'Large' },
  ];

  const { Story } = defineMeta({
    title: 'Kit/Controls/Segmented',
    component: Segmented,
    args: { label: 'Text size', items: SIZES, value: 'normal', size: 'md' },
    argTypes: { size: { control: 'inline-radio', options: ['md', 'sm'] }, items: { control: 'object' } },
  });
</script>

<Story name="Playground" />

<Story
  name="Small"
  args={{
    size: 'sm',
    label: 'Layout',
    value: 'unified',
    items: [
      { value: 'unified', label: 'Unified' },
      { value: 'split', label: 'Split' },
    ],
  }}
/>

<Story
  name="Icons"
  args={{
    label: 'Diff',
    icons: true,
    value: 'unified',
    items: [
      { value: 'unified', label: 'Unified', icon: List },
      { value: 'split', label: 'Side by side', icon: Columns2 },
    ],
  }}
/>

<Story name="States" asChild>
  <Rows>
    {#each ['hover', 'hover active', 'focus-visible'] as force (force)}
      <Row name={force}>
        <Segmented
          label="States"
          value="one"
          onchange={() => undefined}
          items={[
            { value: 'one', label: 'On' },
            { value: 'two', label: force },
            { value: 'three', label: 'Off', disabled: true },
          ]}
          data-force={force}
          data-force-on="[role='radio']:nth-child(2)"
        />
      </Row>
    {/each}
    <Row name="disabled">
      <Segmented
        label="Off"
        disabled
        value="one"
        items={[
          { value: 'one', label: 'One' },
          { value: 'two', label: 'Two' },
        ]}
      />
    </Row>
    <Row name="a reason">
      <Segmented
        label="Reason"
        value="one"
        onchange={() => undefined}
        items={[
          { value: 'one', label: 'Local' },
          { value: 'two', label: 'Remote', why: 'Only with a remote' },
        ]}
      />
    </Row>
  </Rows>
</Story>
