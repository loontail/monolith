<script module lang="ts">
  // ErrorState: it could not be read. The reason in words, the raw message folded under Details (here
  // unfolded too), one action or two, an action that runs; on a page, in a panel, in a card's row
  // (its words in red there); long words and a narrow column.
  import { defineMeta } from '@storybook/svelte-vite';
  import CardList from '../../../src/CardList.svelte';
  import ErrorState from '../../../src/ErrorState.svelte';
  import type { StateViewProps } from '../../../src/types';

  const LONG = 'C:/work/atlas/crates/runtime/src/session/lifecycle/resize_callers_of_the_terminal.rs';
  const DETAILS = 'net::ERR_CONNECTION_TIMED_OUT (0x80072EE2) while connecting to 127.0.0.1:5173';
  const nothing = () => undefined;

  const { Story } = defineMeta({
    title: 'Kit/Containers & feedback/ErrorState',
    component: ErrorState,
    render: template,
    args: {
      scale: 'page',
      title: 'This page did not load',
      text: 'The server did not answer',
      details: DETAILS,
      actions: [{ label: 'Reload', onclick: nothing }],
    },
    argTypes: {
      scale: { control: 'inline-radio', options: ['page', 'panel', 'row'] },
      text: { control: 'text' },
      details: { control: 'text' },
    },
  });
</script>

{#snippet template(args: StateViewProps)}
  <div class="flex h-[320px] w-[640px] flex-col border border-line">
    {#if args.scale === 'row'}
      <CardList label="Stashes"><ErrorState {...args} /></CardList>
    {:else}
      <ErrorState {...args} />
    {/if}
  </div>
{/snippet}

<Story name="Playground" />

<!-- Details unfolded: the raw message in a box of its own, with its copy button. -->
<Story
  name="Details unfolded"
  play={async ({ canvasElement }) => {
    canvasElement.querySelector<HTMLButtonElement>('[data-state-view] button[aria-expanded]')?.click();
  }}
/>

<Story
  name="Page, two actions"
  args={{
    title: 'Git cannot read this folder',
    text: 'C:\\src\\atlas belongs to another Windows user, so Git refuses to work in it.',
    details: undefined,
    actions: [
      { label: 'Trust this folder', onclick: nothing },
      { label: 'Try again', onclick: nothing },
    ],
  }}
/>

<Story
  name="Panel, running"
  args={{
    scale: 'panel',
    title: 'This chat did not load',
    text: 'The transcript could not be read',
    details: undefined,
    actions: [{ label: 'Try again', busy: true, onclick: nothing }],
  }}
/>

<Story
  name="Panel, with details"
  args={{ scale: 'panel', title: 'The server stopped', text: 'It ended with code 1', actions: [] }}
/>

<Story
  name="Row"
  args={{
    scale: 'row',
    title: undefined,
    details: undefined,
    text: 'The stash could not be read, the index is locked',
    actions: [{ label: 'Try again', onclick: nothing }],
  }}
/>

<Story name="Long words" args={{ title: LONG, text: LONG, details: `${LONG}\n${DETAILS}\n${DETAILS}` }} />

<Story name="Narrow" asChild>
  <div class="grid w-[260px] gap-3">
    <div class="flex h-[280px] flex-col border border-line">
      <ErrorState
        scale="page"
        title="This page did not load"
        text="The server did not answer"
        details={DETAILS}
        actions={[{ label: 'Reload', onclick: nothing }]}
      />
    </div>
    <CardList label="wrap">
      <ErrorState scale="row" wrap text={LONG} actions={[{ label: 'Try again', onclick: nothing }]} />
    </CardList>
  </div>
</Story>
