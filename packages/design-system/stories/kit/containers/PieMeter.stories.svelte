<script module lang="ts">
  // PieMeter: how much is used up as a small pie in a ring, a chat's context beside its "38k / 200k".
  // Amber from 80 % or as the caller says; without a label it is a mark beside words that say it.
  import { defineMeta } from '@storybook/svelte-vite';
  import PieMeter from '../../../src/PieMeter.svelte';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const { Story } = defineMeta({
    title: 'Kit/Containers & feedback/PieMeter',
    component: PieMeter,
    args: { value: 19, label: 'Context' },
    argTypes: {
      value: { control: { type: 'range', min: 0, max: 100, step: 1 } },
      tone: { control: 'select', options: [undefined, 'muted', 'attention'] },
      label: { control: 'text' },
    },
  });
</script>

<Story name="Playground" />

<Story name="Values" asChild>
  <Rows>
    <Row name="0 to 100">
      {#each [0, 5, 19, 38, 50, 66, 79] as value (value)}
        <PieMeter {value} label="{value} %" />
      {/each}
    </Row>
    <Row name="from 80">
      {#each [80, 91, 100] as value (value)}
        <PieMeter {value} label="{value} %" />
      {/each}
    </Row>
    <Row name="−20, 140, NaN">
      <PieMeter value={-20} label="Below" />
      <PieMeter value={140} label="Past" />
      <PieMeter value={Number.NaN} label="None" />
    </Row>
    <Row name="tone given">
      <PieMeter value={95} tone="muted" label="Muted at 95" />
      <PieMeter value={20} tone="attention" label="Amber at 20" />
    </Row>
  </Rows>
</Story>

<!-- As the chat's head has it: the words say the same, so the pie has no name of its own. -->
<Story name="Beside its words" asChild>
  <Rows>
    <Row name="context">
      <span class="flex items-center gap-1.5 text-label text-muted tabular-nums">
        <PieMeter value={19} />38k / 200k
      </span>
      <span class="flex items-center gap-1.5 text-label text-muted tabular-nums">
        <PieMeter value={86} />172k / 200k
      </span>
    </Row>
  </Rows>
</Story>
