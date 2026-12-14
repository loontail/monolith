<script module lang="ts">
  // DecisionFrame: a question only the user answers: what it is (`title`), where (`context`), its
  // whole content, and the buttons. Amber where it waits on the user (`attention`), plain for a plan
  // to approve. A word over the title (`label`), lines under it (`sub`), the way to the other
  // questions before the context (`before`), the time left after it (`after`); content that scrolls;
  // words that do not fit.
  import { defineMeta } from '@storybook/svelte-vite';
  import Button from '../../../src/Button.svelte';
  import DecisionBox from '../../../src/DecisionBox.svelte';
  import DecisionFrame from '../../../src/DecisionFrame.svelte';
  import IconButton from '../../../src/IconButton.svelte';
  import { ChevronLeft, ChevronRight } from '../../../src/icons';
  import type { DecisionFrameProps } from '../../../src/types';

  const LONG = 'C:/work/atlas/crates/runtime/src/session/lifecycle/resize_callers_of_the_terminal.rs';
  const PLAN = Array.from(
    { length: 24 },
    (_, i) =>
      `${i + 1}. Step ${i + 1} of the plan: clamp the size, keep the last one, cover both with a test.`,
  ).join('\n');

  type Args = Omit<DecisionFrameProps, 'children' | 'actions' | 'before' | 'after' | 'sub'>;

  const { Story } = defineMeta({
    title: 'Kit/Overlays/DecisionFrame',
    component: DecisionFrame,
    render: template,
    args: { title: 'Run this command?', context: 'atlas', tone: 'attention' },
    argTypes: {
      tone: { control: 'inline-radio', options: ['attention', 'plain'] },
      label: { control: 'text' },
      context: { control: 'text' },
    },
  });
</script>

{#snippet buttons()}
  <Button variant="primary" hint="Ctrl Enter">Allow once</Button>
  <Button>Always allow…</Button>
  <span class="flex-1"></span>
  <Button variant="danger">Deny</Button>
{/snippet}

{#snippet template(args: Args)}
  <DecisionFrame {...args} class="max-w-[700px]">
    <DecisionBox>cargo test -p bridge -- --nocapture</DecisionBox>
    {#snippet actions()}{@render buttons()}{/snippet}
  </DecisionFrame>
{/snippet}

<Story name="Playground" />

<!-- A plan to approve: plain, its words not code. -->
<Story name="Plain" asChild>
  <DecisionFrame title="Approve this plan?" tone="plain" class="max-w-[700px]">
    <DecisionBox mono={false}>
      1. Clamp the size. 2. Keep the last one. 3. Cover both with a test.
    </DecisionBox>
    {#snippet actions()}<Button variant="primary">Approve</Button><Button variant="ghost">
        Keep planning
      </Button>{/snippet}
  </DecisionFrame>
</Story>

<!-- A question of several: its header over the title, the way to the others, the time left, who asks. -->
<Story name="Every part" asChild>
  <DecisionFrame
    title="Which branch should the release go to?"
    label="Release"
    context="atlas"
    class="max-w-[700px]"
  >
    {#snippet before()}
      <span class="flex items-center gap-0.5 text-label text-muted">
        <IconButton label="Previous question" icon={ChevronLeft} size="xs" />
        2 of 3
        <IconButton label="Next question" icon={ChevronRight} size="xs" />
      </span>
    {/snippet}
    {#snippet after()}<span class="text-label text-attention tabular-nums">4:52</span>{/snippet}
    {#snippet sub()}
      <span class="text-muted">Asked by the agent release-notes</span>
      <span class="text-muted">It needs the answer to tag the commit</span>
    {/snippet}
    <DecisionBox mono={false}>main, or release/5.5</DecisionBox>
    {#snippet actions()}<Button variant="primary">main</Button><Button>release/5.5</Button>{/snippet}
  </DecisionFrame>
</Story>

<!-- Its content scrolls in its height; the buttons stay. -->
<Story name="Content that scrolls" asChild>
  <DecisionFrame title="Approve this plan?" tone="plain" class="max-h-[420px] max-w-[700px]">
    <DecisionBox mono={false}>{PLAN}</DecisionBox>
    {#snippet actions()}<Button variant="primary">Approve</Button>{/snippet}
  </DecisionFrame>
</Story>

<Story name="Long words" asChild>
  <div class="max-w-[392px]">
    <DecisionFrame title={LONG} context={LONG} label={LONG}>
      <DecisionBox>{LONG}</DecisionBox>
      <DecisionBox mono={false}>{LONG}</DecisionBox>
      {#snippet actions()}{@render buttons()}{/snippet}
    </DecisionFrame>
  </div>
</Story>
