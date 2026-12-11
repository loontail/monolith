<script module lang="ts">
  // ProgressBar: how much of something is used up, its figure beside it. Muted, amber from 80 %
  // (or as the caller says); its widths; on a selected ground (the card at a menu's head); values
  // past its ends.
  import { defineMeta } from '@storybook/svelte-vite';
  import ProgressBar from '../../../src/ProgressBar.svelte';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const WIDTHS = [46, 110, 120, 'full'] as const;

  const { Story } = defineMeta({
    title: 'Kit/Containers & feedback/ProgressBar',
    component: ProgressBar,
    args: { value: 38, label: '5 hours', width: 110, on: 'card' },
    argTypes: {
      value: { control: { type: 'range', min: 0, max: 100, step: 1 } },
      tone: { control: 'select', options: [undefined, 'muted', 'attention'] },
      width: { control: 'select', options: WIDTHS },
      on: { control: 'inline-radio', options: ['card', 'selected'] },
    },
  });
</script>

<Story name="Playground" />

<!-- Amber from 80; below 0, past 100 and no figure at all draw as their ends. -->
<Story name="Values" asChild>
  <Rows>
    {#each [0, 1, 38, 79, 80, 91, 100] as value (value)}
      <Row name="{value} %">
        <ProgressBar {value} label="Week" />
        <span class="text-label text-muted tabular-nums">{value}%</span>
      </Row>
    {/each}
    <Row name="−20, 140, NaN">
      <ProgressBar value={-20} label="Below" />
      <ProgressBar value={140} label="Past" />
      <ProgressBar value={Number.NaN} label="None" />
    </Row>
  </Rows>
</Story>

<Story name="Tone given" asChild>
  <Rows>
    <Row name="muted at 95"><ProgressBar value={95} tone="muted" label="Week" /></Row>
    <Row name="attention at 20"><ProgressBar value={20} tone="attention" label="Week" /></Row>
  </Rows>
</Story>

<Story name="Widths" asChild>
  <Rows>
    {#each WIDTHS as width (width)}
      <Row name={String(width)}>
        <span class="flex w-[320px] items-center gap-2">
          <ProgressBar value={62} {width} label="Session" />
        </span>
      </Row>
    {/each}
  </Rows>
</Story>

<!-- On the selected ground of a menu's head card its track is the window's ground. -->
<Story name="On a selected ground" asChild>
  <Rows>
    <Row name="card">
      <span class="flex items-center gap-2 rounded-md bg-selected px-3 py-2">
        <span class="text-label">5 hours</span>
        <ProgressBar value={38} on="selected" label="5 hours" />
        <span class="text-label text-muted tabular-nums">38%</span>
      </span>
      <span class="flex items-center gap-2 rounded-md bg-selected px-3 py-2">
        <span class="text-label">Week</span>
        <ProgressBar value={91} on="selected" label="Week" />
        <span class="text-label text-muted tabular-nums">91%</span>
      </span>
    </Row>
  </Rows>
</Story>
