<script module lang="ts">
  // Timeline: where a video or a sound is. What has played, what is read already (`buffered`), the
  // knob, and under the pointer the time a click goes to; a click or a drag goes there, the arrows
  // step 5 s, Page Up and Down a tenth, Home and End to the ends. At the start, midway, at the end,
  // nothing read yet, a length not yet known, off, the keys' focus, and narrow.
  import { defineMeta } from '@storybook/svelte-vite';
  import Timeline from '../../../src/Timeline.svelte';
  import type { TimelineProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  /** "1:05", or "1:02:05" past an hour. */
  function format(seconds: number): string {
    const s = Math.max(0, Math.floor(seconds));
    const [h, m, r] = [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60];
    const two = (n: number) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${two(m)}:${two(r)}` : `${m}:${two(r)}`;
  }

  const keep = () => undefined;
  /** Where the live one is: a click, a drag and the keys move it. */
  let live = $state(42);

  const { Story } = defineMeta({
    title: 'Kit/Rows & lists/Timeline',
    component: Timeline,
    render: template,
    args: { value: 42, max: 185, buffered: [[0, 120]], label: 'Position', format, onseek: keep },
    argTypes: {
      value: { control: { type: 'range', min: 0, max: 185 } },
      max: { control: 'number' },
      buffered: { control: 'object' },
      format: { control: false },
      onseek: { control: false },
    },
  });
</script>

{#snippet template(args: TimelineProps)}
  <div class="w-96"><Timeline {...args} /></div>
{/snippet}

<!-- The props as the controls set them. -->
<Story name="Playground" />

<!-- It moves: click, drag, or the keys once it has the focus. -->
<Story name="Live" asChild>
  <div class="grid w-96 gap-2">
    <Timeline
      value={live}
      max={185}
      buffered={[[0, 140]]}
      label="Position"
      {format}
      onseek={(t) => (live = t)}
    />
    <span class="text-label text-muted tabular-nums">{format(live)} / {format(185)}</span>
  </div>
</Story>

<!-- Where it is, what is read, its states. -->
<Story name="States" asChild>
  <Rows>
    <Row name="start">
      <div class="w-96"><Timeline value={0} max={185} label="Start" {format} onseek={keep} /></div>
    </Row>
    <Row name="midway">
      <div class="w-96">
        <Timeline value={92} max={185} buffered={[[0, 120]]} label="Midway" {format} onseek={keep} />
      </div>
    </Row>
    <Row name="end">
      <div class="w-96">
        <Timeline value={185} max={185} buffered={[[0, 185]]} label="End" {format} onseek={keep} />
      </div>
    </Row>
    <Row name="read in parts">
      <div class="w-96">
        <Timeline
          value={30}
          max={185}
          buffered={[
            [0, 60],
            [90, 130],
          ]}
          label="Parts"
          {format}
          onseek={keep}
        />
      </div>
    </Row>
    <Row name="length unknown">
      <div class="w-96"><Timeline value={0} max={0} label="Unknown" {format} onseek={keep} /></div>
    </Row>
    <Row name="off">
      <div class="w-96">
        <Timeline value={60} max={185} buffered={[[0, 120]]} label="Off" {format} onseek={keep} disabled />
      </div>
    </Row>
    <Row name="keys' focus">
      <div class="w-96">
        <Timeline value={60} max={185} label="Focus" {format} onseek={keep} data-force="focus-visible" />
      </div>
    </Row>
    <Row name="an hour, 120 px">
      <div class="w-30">
        <Timeline value={3725} max={7322} buffered={[[0, 4000]]} label="Long" {format} onseek={keep} />
      </div>
    </Row>
  </Rows>
</Story>
