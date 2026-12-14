<script module lang="ts">
  // StepDots: where one is in a few steps (the questions of a card). A dot each, filled once its step
  // is done, the current one in the words' colour; the label says the numbers.
  import { defineMeta } from '@storybook/svelte-vite';
  import StepDots from '../../../src/StepDots.svelte';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const { Story } = defineMeta({
    title: 'Kit/Containers & feedback/StepDots',
    component: StepDots,
    args: { done: [true, false, false], current: 1, label: 'Question 2 of 3' },
    argTypes: { current: { control: { type: 'number', min: 0, max: 9 } } },
  });
</script>

<Story name="Playground" />

<Story name="Steps" asChild>
  <Rows>
    <Row name="first of 3"><StepDots done={[false, false, false]} current={0} label="Question 1 of 3" /></Row>
    <Row name="second of 3"><StepDots done={[true, false, false]} current={1} label="Question 2 of 3" /></Row>
    <Row name="back to a done one">
      <StepDots done={[true, true, false]} current={0} label="Question 1 of 3" />
    </Row>
    <Row name="last, all done"><StepDots done={[true, true]} current={1} label="Question 2 of 2" /></Row>
    <Row name="skipped one">
      <StepDots done={[true, false, true, false]} current={3} label="Question 4 of 4" />
    </Row>
    <Row name="many">
      <StepDots
        done={[true, true, true, true, true, false, false, false, false, false]}
        current={5}
        label="Question 6 of 10"
      />
    </Row>
  </Rows>
</Story>

<!-- In a card's head, as the questions have it: the dots beside the words that say the same. -->
<Story name="In a head" asChild>
  <div class="flex w-[360px] items-center gap-2 rounded-md border border-line surface-card px-3.5 py-2.5">
    <span class="min-w-0 flex-1 truncate font-semibold">Which currency should invoices round in?</span>
    <StepDots done={[true, false, false]} current={1} label="Question 2 of 3" />
  </div>
</Story>
