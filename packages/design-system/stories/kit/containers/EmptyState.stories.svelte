<script module lang="ts">
  // EmptyState: there is nothing, and what can be done about it (StateView `of="empty"`). On a page,
  // in a panel, in a card's row; with no action, one, two; an action that runs or is off with its
  // reason; long words; a row in a narrow column that wraps (`wrap`).
  import { defineMeta } from '@storybook/svelte-vite';
  import CardList from '../../../src/CardList.svelte';
  import EmptyState from '../../../src/EmptyState.svelte';
  import type { StateViewProps } from '../../../src/types';

  const LONG = 'C:/work/atlas/crates/runtime/src/session/lifecycle/resize_callers_of_the_terminal.rs';
  const nothing = () => undefined;

  const { Story } = defineMeta({
    title: 'Kit/Containers & feedback/EmptyState',
    component: EmptyState,
    render: template,
    args: {
      scale: 'page',
      title: 'bracket.FCStd',
      text: 'Monolith cannot draw CAD models such as STEP, IGES, BREP and FreeCAD files.',
      actions: [
        { label: 'Show in Explorer', onclick: nothing },
        { label: 'Show bytes', onclick: nothing },
      ],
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
      <CardList label="Changes"><EmptyState {...args} /></CardList>
    {:else}
      <EmptyState {...args} />
    {/if}
  </div>
{/snippet}

<Story name="Playground" />

<Story
  name="Page, one action"
  args={{ title: 'No chats yet', text: 'Start one.', actions: [{ label: 'New chat', onclick: nothing }] }}
/>

<Story name="Page, words only" args={{ title: undefined, text: 'Nothing to show here.', actions: [] }} />

<Story
  name="Panel"
  args={{
    scale: 'panel',
    title: 'No repository',
    text: 'This folder is not a Git repository.',
    actions: [
      { label: 'Create repository', onclick: nothing },
      { label: 'Clone into this folder', onclick: nothing },
    ],
  }}
/>

<Story
  name="Panel, running and off"
  args={{
    scale: 'panel',
    title: 'No repository',
    text: 'This folder is not a Git repository.',
    actions: [
      { label: 'Creating', busy: true, onclick: nothing },
      { label: 'Clone into this folder', why: 'Git is not installed', onclick: nothing },
    ],
  }}
/>

<Story name="Row" args={{ scale: 'row', title: undefined, text: 'No changes', actions: [] }} />

<Story
  name="Long words"
  args={{ title: LONG, text: LONG, actions: [{ label: 'Open folder', onclick: nothing }] }}
/>

<!-- In a narrow column: a row cuts its words, or wraps them with `wrap`, its action going under. -->
<Story name="Narrow rows" asChild>
  <div class="grid w-[260px] gap-3">
    <CardList label="cut">
      <EmptyState scale="row" text={LONG} actions={[{ label: 'Refresh', onclick: nothing }]} />
    </CardList>
    <CardList label="wrap">
      <EmptyState scale="row" wrap text={LONG} actions={[{ label: 'Refresh', onclick: nothing }]} />
    </CardList>
    <EmptyState scale="row" text="A plain line outside a card" />
  </div>
</Story>
