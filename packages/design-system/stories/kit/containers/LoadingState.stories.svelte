<script module lang="ts">
  // LoadingState: something is on its way, a spinner and no more. In the middle of a page or a
  // panel; at the start of a row before its words (or in its middle alone). Words only where the
  // room does not say what comes; long ones wrap, in a row they are cut. It shows after 200 ms
  // (`after`) and fades in: these stories give `after: 0` so the picture has it.
  import { defineMeta } from '@storybook/svelte-vite';
  import CardList from '../../../src/CardList.svelte';
  import LoadingState from '../../../src/LoadingState.svelte';
  import type { LoadingStateProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const LONG = 'C:/work/atlas/crates/runtime/src/session/lifecycle/resize_callers_of_the_terminal.rs';

  const { Story } = defineMeta({
    title: 'Kit/Containers & feedback/LoadingState',
    component: LoadingState,
    render: template,
    args: { scale: 'page', text: undefined, live: true, after: 0 },
    argTypes: {
      scale: { control: 'inline-radio', options: ['page', 'panel', 'row'] },
      text: { control: 'text' },
      after: { control: { type: 'number', min: 0, step: 50 } },
    },
  });
</script>

{#snippet template(args: LoadingStateProps)}
  <div class="flex h-[240px] w-[560px] flex-col border border-line">
    {#if args.scale === 'row'}
      <CardList label="Changes"><LoadingState {...args} /></CardList>
    {:else}
      <LoadingState {...args} />
    {/if}
  </div>
{/snippet}

<Story name="Playground" />

<Story name="Page, with words" args={{ text: 'Looking for a repository in C:\\src\\atlas' }} />

<Story name="Panel" args={{ scale: 'panel', text: 'Reading the folder' }} />

<!-- Late: the default 200 ms, then the fade. -->
<Story name="Late" args={{ after: 200 }} />

<Story name="Rows" asChild>
  <div class="grid w-[392px] gap-3">
    <CardList label="alone"><LoadingState scale="row" after={0} /></CardList>
    <CardList label="with words"><LoadingState scale="row" text="Fetching origin" after={0} /></CardList>
    <CardList label="long words"><LoadingState scale="row" text={LONG} after={0} /></CardList>
    <LoadingState scale="row" text="A plain line outside a card" after={0} />
  </div>
</Story>

<Story name="Long words" asChild>
  <Rows>
    <Row name="page">
      <div class="flex h-[200px] w-[400px] flex-col border border-line">
        <LoadingState scale="page" text="Looking for a repository in {LONG}" after={0} />
      </div>
    </Row>
    <Row name="narrow">
      <div class="flex h-[200px] w-[200px] flex-col border border-line">
        <LoadingState text={LONG} after={0} />
      </div>
    </Row>
  </Rows>
</Story>
