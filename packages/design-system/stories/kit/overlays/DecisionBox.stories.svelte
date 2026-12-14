<script module lang="ts">
  // DecisionBox: what a decision is about, in full: a command, a path, the text of a plan, sunk into
  // its card. Code in the mono face, words in the text's; a long one scrolls from `max` px and takes
  // the keys' focus to be scrolled; words without a place to break wrap anywhere.
  import { defineMeta } from '@storybook/svelte-vite';
  import Button from '../../../src/Button.svelte';
  import DecisionBox from '../../../src/DecisionBox.svelte';
  import DecisionFrame from '../../../src/DecisionFrame.svelte';
  import type { DecisionBoxProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const LONG = 'C:/work/atlas/crates/runtime/src/session/lifecycle/resize_callers_of_the_terminal.rs';
  const DIFF = Array.from({ length: 30 }, (_, i) => `+ line ${i + 1}: let size = size.clamp(MIN, MAX);`).join(
    '\n',
  );

  const LINES = ['cd crates/runtime', 'cargo build --release', 'cargo test'].join('\n');

  type Args = Omit<DecisionBoxProps, 'children'> & { text: string };

  const { Story } = defineMeta({
    title: 'Kit/Overlays/DecisionBox',
    component: DecisionBox,
    render: template,
    args: { text: 'cargo test -p bridge -- --nocapture', mono: true },
    argTypes: {
      text: { control: 'text', description: 'What it holds (the `children` snippet).' },
      max: { control: 'number' },
    },
  });
</script>

<!-- In its card, as a decision has it. -->
{#snippet template({ text, ...args }: Args)}
  <DecisionFrame title="Run this command?" context="atlas" class="max-w-[640px]">
    <DecisionBox {...args}>{text}</DecisionBox>
    {#snippet actions()}<Button variant="primary">Allow once</Button>{/snippet}
  </DecisionFrame>
{/snippet}

<Story name="Playground" />

<Story
  name="Words"
  args={{ text: 'Clamp the size of the terminal, keep the last one, cover both with a test.', mono: false }}
/>

<!-- From `max` px it scrolls, and the keys can scroll it. -->
<Story name="Scrolls" args={{ text: DIFF, max: 180 }} />

<Story name="Kinds" asChild>
  <Rows>
    <Row name="code">
      <DecisionBox class="w-[480px]">git push --force-with-lease origin task/usage-ring</DecisionBox>
    </Row>
    <Row name="words">
      <DecisionBox mono={false} class="w-[480px]">Delete the branch task/usage-ring on origin.</DecisionBox>
    </Row>
    <Row name="lines">
      <DecisionBox class="w-[480px]">{LINES}</DecisionBox>
    </Row>
    <Row name="scrolls, focus">
      <DecisionBox max={100} class="w-[480px]" data-force="focus-visible">{DIFF}</DecisionBox>
    </Row>
    <Row name="long">
      <DecisionBox class="w-[280px]">{LONG}</DecisionBox>
    </Row>
  </Rows>
</Story>
