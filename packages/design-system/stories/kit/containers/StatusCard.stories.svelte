<script module lang="ts">
  // StatusCard: a card that floats in a corner of a view and says what runs there or how it ended.
  // Running (a spinner for its mark) with a figure and a bar and a Cancel that may be off; ended
  // with a tone, small buttons, a cross; among the notices (`notice`), and on the frame (`ground`);
  // long words and a narrow card.
  import { defineMeta } from '@storybook/svelte-vite';
  import Button from '../../../src/Button.svelte';
  import { Ban, CircleCheck, Download, GitBranch, Info } from '../../../src/icons';
  import StatusCard from '../../../src/StatusCard.svelte';
  import type { StatusCardProps, Tone } from '../../../src/types';

  const TONES = ['fg', 'muted', 'attention', 'ok', 'error', 'info'] as const satisfies readonly Tone[];
  const LONG = 'C:/work/atlas/crates/runtime/src/session/lifecycle/resize_callers_of_the_terminal.rs';
  const nothing = () => undefined;

  type Args = Omit<StatusCardProps, 'children' | 'actions'> & { words?: string };

  const { Story } = defineMeta({
    title: 'Kit/Containers & feedback/StatusCard',
    component: StatusCard,
    render: template,
    args: {
      title: 'Pushing to origin/main',
      words: 'Resolving deltas',
      figure: '87%',
      progress: 87,
      closeLabel: 'Cancel',
      onclose: nothing,
      closeOff: false,
      notice: false,
      ground: false,
    },
    argTypes: {
      words: { control: 'text', description: 'The quieter words (the `children` snippet).' },
      tone: { control: 'select', options: TONES },
      role: { control: 'inline-radio', options: ['status', 'alert'] },
      progress: { control: { type: 'range', min: 0, max: 100, step: 1 } },
      icon: { control: false },
    },
  });
</script>

{#snippet template({ words, ...args }: Args)}
  <div class="w-[340px]">
    <StatusCard {...args}>
      {#if words}{words}{/if}
    </StatusCard>
  </div>
{/snippet}

<Story name="Playground" />

<!-- What runs cannot be stopped now: its Cancel is off. -->
<Story
  name="Running, cannot stop"
  args={{ closeOff: true, words: 'Writing objects', figure: '12%', progress: 12 }}
/>

<Story name="Running, no bar" args={{ progress: null, figure: undefined, words: 'Waiting for origin' }} />

<Story name="Ended" asChild>
  <div class="grid w-[680px] grid-cols-2 items-start gap-3">
    <StatusCard icon={Ban} tone="error" role="alert" title="Pushing to origin/main failed" onclose={nothing}>
      origin/main has commits you do not have.
      {#snippet actions()}
        <Button variant="quiet" size="sm">Pull</Button>
        <Button variant="ghost" size="sm">Show output</Button>
      {/snippet}
    </StatusCard>
    <StatusCard icon={GitBranch} tone="attention" title="Rebasing task/git-hunks onto main">
      Stopped at “Commit box keeps the draft” · 2 conflicts
      {#snippet actions()}
        <Button variant="quiet" size="sm">Continue</Button>
        <Button variant="ghost" size="sm">Skip</Button>
        <Button variant="ghost" size="sm">Abort</Button>
      {/snippet}
    </StatusCard>
    <StatusCard icon={CircleCheck} tone="ok" title="Pushed 2 commits to origin/main" onclose={nothing} />
    <StatusCard icon={Info} tone="info" title="Fetched origin">Nothing new since 19:40</StatusCard>
    <StatusCard icon={Info} tone="muted" title="A muted one, without a cross" />
    <StatusCard icon={Download} title="A plain one, an action running" onclose={nothing}>
      {#snippet actions()}
        <Button variant="quiet" size="sm" busy>Retrying</Button>
      {/snippet}
    </StatusCard>
  </div>
</Story>

<!-- Among the notices, a toast as they are; on the frame in the side bar's tone. -->
<Story name="Among the notices" parameters={{ frame: 'frame' }} asChild>
  <div class="grid w-[256px] gap-1.5">
    <StatusCard
      notice
      title="Downloading the update"
      figure="42%"
      progress={42}
      closeLabel="Cancel"
      onclose={nothing}
    >
      Monolith 0.9.4
    </StatusCard>
    <StatusCard notice ground icon={CircleCheck} tone="ok" title="The update is ready" onclose={nothing}>
      {#snippet actions()}
        <Button variant="quiet" size="sm">Restart</Button>
      {/snippet}
    </StatusCard>
  </div>
</Story>

<Story name="Long words and narrow" asChild>
  <div class="grid gap-4">
    <div class="w-[340px]">
      <StatusCard title="Pushing {LONG}" figure="87%" progress={87} closeLabel="Cancel" onclose={nothing}>
        {LONG}
      </StatusCard>
    </div>
    <div class="w-[220px]">
      <StatusCard
        icon={Ban}
        tone="error"
        role="alert"
        title="Pushing to origin/main failed"
        onclose={nothing}
      >
        origin/main has commits you do not have.
        {#snippet actions()}
          <Button variant="quiet" size="sm">Pull</Button>
          <Button variant="ghost" size="sm">Show output</Button>
        {/snippet}
      </StatusCard>
    </div>
  </div>
</Story>

<Story name="Cross states" asChild>
  <div class="grid w-[340px] gap-3">
    {#each [['hover', 'hover'], ['pressed', 'hover active'], ['focus', 'focus-visible']] as const as [name, force] (name)}
      <StatusCard
        icon={CircleCheck}
        tone="ok"
        title="Cross {name}"
        onclose={nothing}
        data-force={force}
        data-force-on="button"
      />
    {/each}
  </div>
</Story>
