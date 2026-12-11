<script module lang="ts">
  // IslandSide: a part of a view that stands as an island of its own beside the view's (a document's
  // outline, an archive's tree, settings' list). In an island that may be split (`Island split`) it
  // is drawn there, its edge the frame between the two (IslandGap); elsewhere it stands in the
  // view's row as a column on the side's ground with a line beside it and its edge on that line. At
  // the start or at the end; `rest` is what the view keeps beside it, so in a narrow island it gives
  // way.
  import { defineMeta } from '@storybook/svelte-vite';
  import Bar from '../../../src/Bar.svelte';
  import Island from '../../../src/Island.svelte';
  import IslandSide from '../../../src/IslandSide.svelte';

  /** The sides' widths: the story's own, for the page. */
  const widths = $state<Record<string, number | null>>({});

  /** An edge as the window's panes have it: the width kept, its default until one is. */
  function side(id: string, label: string) {
    const fallback = 240;
    return {
      width: (max: number) => Math.min(max, widths[id] ?? fallback),
      edge: {
        label,
        min: 180,
        most: 420,
        default: fallback,
        onchange: (width: number) => (widths[id] = width),
        onreset: () => (widths[id] = null),
      },
    };
  }

  const { Story } = defineMeta({
    title: 'Kit/Containers & feedback/IslandSide',
    component: IslandSide,
    render: template,
    args: { at: 'start', rest: 320 },
    argTypes: { at: { control: 'inline-radio', options: ['start', 'end'] } },
    parameters: { frame: 'frame' },
  });
</script>

{#snippet outline()}
  <div class="min-h-0 flex-1 overflow-y-auto px-2.5 pt-page-gap pb-2.5">
    {#each ['Overview', 'Install', 'Usage', 'Options', 'A heading with a long name that is cut', 'Licence'] as name (name)}
      <div class="flex h-row items-center px-2 text-muted"><span class="truncate">{name}</span></div>
    {/each}
  </div>
{/snippet}

{#snippet view(title: string)}
  <div class="flex min-w-0 flex-1 flex-col" data-pane>
    <Bar inset="file" {title} />
    <p class="p-6 text-muted">The document</p>
  </div>
{/snippet}

<!-- In an island that may be split: an island of its own beside the view's. -->
{#snippet template(args: { at?: 'start' | 'end'; rest: number })}
  <Island split class="h-[400px] w-[900px]">
    <div class="flex min-h-0 flex-1">
      <IslandSide {...args} {...side('playground', 'Width of the outline')}>{@render outline()}</IslandSide>
      {@render view('README.md')}
    </div>
  </Island>
{/snippet}

<Story name="Playground" />

<Story name="At the end" args={{ at: 'end' }} />

<!-- In an island that is not split: a column in the view's row, a line beside it, its edge on it. -->
<Story name="In the view's row" asChild>
  <div class="grid gap-2">
    {#each ['start', 'end'] as const as at (at)}
      <Island class="h-[300px] w-[900px]">
        <div class="flex min-h-0 flex-1">
          {#if at === 'end'}{@render view('README.md')}{/if}
          <IslandSide {at} rest={320} {...side(`row-${at}`, 'Width of the outline')}>
            {@render outline()}
          </IslandSide>
          {#if at === 'start'}{@render view('README.md')}{/if}
        </div>
      </Island>
    {/each}
  </div>
</Story>

<!-- A narrow island: the side takes the room the view leaves it, down to its least. -->
<Story name="Narrow" asChild>
  <Island split class="h-[300px] w-[520px]">
    <div class="flex min-h-0 flex-1">
      <IslandSide rest={320} {...side('narrow', 'Width of the outline')}>{@render outline()}</IslandSide>
      {@render view('README.md')}
    </div>
  </Island>
</Story>
