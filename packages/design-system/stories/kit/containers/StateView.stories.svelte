<script module lang="ts">
  // StateView: what stands where there is nothing to show, empty (`of="empty"`, EmptyState) or
  // failed (`of="error"`, ErrorState). Its three scales: a page (the middle of a tab, centred), a
  // panel (from its start), a row (of a card, or a plain line). Its title, text, raw details folded
  // under a chevron, and up to a few actions: on a page the first of several is primary.
  import { defineMeta } from '@storybook/svelte-vite';
  import CardList from '../../../src/CardList.svelte';
  import StateView from '../../../src/StateView.svelte';
  import type { StateViewProps } from '../../../src/types';
  import Rows from '../../parts/Rows.svelte';

  const nothing = () => undefined;
  const SCALES = ['page', 'panel', 'row'] as const;

  type Args = StateViewProps & { of: 'empty' | 'error' };

  const { Story } = defineMeta({
    title: 'Kit/Containers & feedback/StateView',
    component: StateView,
    render: template,
    args: {
      of: 'empty',
      scale: 'panel',
      title: 'No repository',
      text: 'This folder is not a Git repository.',
      actions: [
        { label: 'Create repository', onclick: nothing },
        { label: 'Clone into this folder', onclick: nothing },
      ],
      live: true,
      wrap: false,
    },
    argTypes: {
      of: { control: 'inline-radio', options: ['empty', 'error'] },
      scale: { control: 'inline-radio', options: SCALES },
      text: { control: 'text' },
      details: { control: 'text' },
    },
  });
</script>

{#snippet template(args: Args)}
  <div class="flex h-[300px] w-[560px] flex-col border border-line">
    {#if args.scale === 'row'}
      <CardList label="Changes"><StateView {...args} /></CardList>
    {:else}
      <StateView {...args} />
    {/if}
  </div>
{/snippet}

<Story name="Playground" />

<!-- Both kinds at every scale, side by side. -->
<Story name="Kinds and scales" asChild>
  <Rows>
    {#each SCALES as scale (scale)}
      <div class="grid grid-cols-2 gap-4">
        {#each ['empty', 'error'] as const as of (of)}
          <div
            class={[
              'flex flex-col',
              scale !== 'row' && 'border border-line',
              scale === 'page' && 'h-[240px]',
            ]}
          >
            {#if scale === 'row'}
              <CardList label="{of} · row">
                <StateView
                  {of}
                  {scale}
                  text={of === 'empty' ? 'No changes' : 'The stash could not be read'}
                  actions={of === 'error' ? [{ label: 'Try again', onclick: nothing }] : []}
                />
              </CardList>
            {:else}
              <StateView
                {of}
                {scale}
                title={of === 'empty' ? 'No chats yet' : 'This chat did not load'}
                text={of === 'empty'
                  ? 'Start one with the button below.'
                  : 'The transcript could not be read.'}
                actions={[{ label: of === 'empty' ? 'New chat' : 'Try again', onclick: nothing }]}
              />
            {/if}
          </div>
        {/each}
      </div>
    {/each}
  </Rows>
</Story>
