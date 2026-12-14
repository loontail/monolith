<script module lang="ts">
  // ChipToggle: a small switch with words (Find's Replace, a filter); keys may show in its tooltip.
  import { defineMeta } from '@storybook/svelte-vite';
  import ChipToggle from '../../../src/ChipToggle.svelte';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const { Story } = defineMeta({
    title: 'Kit/Controls/ChipToggle',
    component: ChipToggle,
    args: { label: 'Replace', pressed: false, keys: ['Ctrl', 'H'] },
  });
</script>

<Story name="Playground" />

<Story name="On" args={{ label: 'Filter', pressed: true, keys: undefined }} />

<Story name="States" asChild>
  <Rows>
    {#each [false, true] as pressed (pressed)}
      <Row name={pressed ? 'on' : 'off'}>
        <ChipToggle label="Rest" {pressed} />
        <ChipToggle label="Hover" {pressed} data-force="hover" />
        <ChipToggle label="Pressed" {pressed} data-force="hover active" />
        <ChipToggle label="Focus" {pressed} data-force="focus-visible" />
        <ChipToggle label="Disabled" {pressed} disabled />
      </Row>
    {/each}
    <Row name="long">
      <span class="w-32"><ChipToggle label="Only the commits of this branch" pressed /></span>
    </Row>
  </Rows>
</Story>
