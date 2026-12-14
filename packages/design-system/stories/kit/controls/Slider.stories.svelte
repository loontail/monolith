<script module lang="ts">
  // Slider: a number in a range (a zoom, a volume), with its value in words for the screen reader
  // (`format`). Its states, upright (`vertical`), and a parent that refuses the change.
  import { defineMeta } from '@storybook/svelte-vite';
  import Slider from '../../../src/Slider.svelte';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const { Story } = defineMeta({
    title: 'Kit/Controls/Slider',
    component: Slider,
    args: { label: 'Zoom', min: 0, max: 100, step: 10, value: 40, format: (n: number) => `${n} %` },
    argTypes: { format: { control: false } },
  });
</script>

<Story name="Playground" />

<Story name="States" asChild>
  <Rows>
    <Row name="rest"><Slider label="Rest" min={0} max={1} step={0.1} value={0.6} /></Row>
    <Row name="hover"><Slider label="Hover" min={0} max={1} step={0.1} value={0.6} data-force="hover" /></Row>
    <Row name="focus">
      <Slider label="Focus" min={0} max={1} step={0.1} value={0.6} data-force="focus-visible" />
    </Row>
    <Row name="disabled"><Slider label="Off" min={0} max={1} step={0.1} value={0.3} disabled /></Row>
    <Row name="ends">
      <Slider label="At the start" min={0} max={1} value={0} /><Slider
        label="At the end"
        min={0}
        max={1}
        value={1}
      />
    </Row>
    <Row name="vertical"><Slider label="Volume" min={0} max={1} step={0.05} value={0.7} vertical /></Row>
  </Rows>
</Story>

<Story name="Refused" args={{ label: 'Refused', value: 30, onchange: () => undefined }} />
