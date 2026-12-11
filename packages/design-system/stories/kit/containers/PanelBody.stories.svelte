<script module lang="ts">
  // PanelBody: the scrolling part of a panel on the right. Plain (its 16 px line, rows apart by a
  // section's gap); with `sections`, its labelled cards 6 px from its sides, 8 apart; under a head
  // that stands over it (it keeps the head's height free over its first row); with a foot that stays
  // (StickyFoot); empty, and a narrow panel.
  import { defineMeta } from '@storybook/svelte-vite';
  import Bar from '../../../src/Bar.svelte';
  import Button from '../../../src/Button.svelte';
  import CardList from '../../../src/CardList.svelte';
  import EmptyState from '../../../src/EmptyState.svelte';
  import FileRow from '../../../src/FileRow.svelte';
  import { Plus } from '../../../src/icons';
  import Island from '../../../src/Island.svelte';
  import ItemRow from '../../../src/ItemRow.svelte';
  import PanelBody from '../../../src/PanelBody.svelte';
  import { scrollEdge } from '../../../src/scrollEdge';
  import StickyFoot from '../../../src/StickyFoot.svelte';

  const nothing = () => undefined;
  const stage = { label: 'Stage', icon: Plus, onclick: nothing };
  const FILES = [
    ['M', 'session.rs', 'crates/runtime/src', 42, 7],
    ['A', 'resize.rs', 'crates/runtime/tests', 31, 0],
    ['M', 'lib.rs', 'crates/pty/src', 10, 1],
    ['D', 'old_resize.rs', 'crates/pty/src', 0, 88],
    ['?', 'notes.md', 'docs', 12, 0],
  ] as const;

  const { Story } = defineMeta({
    title: 'Kit/Containers & feedback/PanelBody',
    component: PanelBody,
    render: template,
    args: { sections: true },
    parameters: { frame: 'frame' },
  });
</script>

{#snippet template(args: { sections?: boolean })}
  <Island class="h-[560px] w-[392px]">
    <div class="relative flex min-h-0 flex-1 flex-col" data-pane>
      <Bar inset="panel" title="Changes" />
      <PanelBody {...args}>
        {@render changes()}
      </PanelBody>
    </div>
  </Island>
{/snippet}

{#snippet changes()}
  <CardList label="Changes">
    {#snippet action()}<Button variant="ghost" size="sm">Stage all</Button>{/snippet}
    {#each FILES as [status, name, path, added, removed] (name)}
      <FileRow {status} {name} {path} {added} {removed} action={stage} onclick={nothing} />
    {/each}
  </CardList>
  <CardList label="Staged">
    <FileRow status="M" name="README.md" added={2} removed={2} onclick={nothing} />
  </CardList>
{/snippet}

<Story name="Playground" />

<!-- Plain: what it holds stands on the panel's 16 px line, a section's gap apart. -->
<Story name="Plain" args={{ sections: false }} />

<!-- Under a head that stands over it: it runs to the pane's top and scrolls under the head. -->
<Story name="Under a head over it" asChild>
  <Island class="h-[400px] w-[392px]">
    <div class="relative flex min-h-0 flex-1 flex-col" data-pane>
      <Bar inset="panel" over title="Agents" />
      <PanelBody sections {@attach scrollEdge}>
        {#each ['Working', 'Background', 'Finished'] as label (label)}
          <CardList {label}>
            {#each Array.from({ length: 4 }, (_, i) => i + 1) as n (n)}
              <ItemRow
                mark={label === 'Working' ? 'working' : 'done'}
                title="{label} agent {n}"
                value="{n * 7}k"
                onclick={nothing}
              />
            {/each}
          </CardList>
        {/each}
      </PanelBody>
    </div>
  </Island>
</Story>

<!-- A foot that stays at its bottom while the rest scrolls under it. -->
<Story name="With a foot" asChild>
  <Island class="h-[420px] w-[392px]">
    <div class="relative flex min-h-0 flex-1 flex-col" data-pane>
      <Bar inset="panel" title="Changes" />
      <PanelBody sections>
        {@render changes()}
        <StickyFoot class="mx-2.5"><Button variant="primary" full>Commit</Button></StickyFoot>
      </PanelBody>
    </div>
  </Island>
</Story>

<Story name="Empty" asChild>
  <Island class="h-[300px] w-[392px]">
    <div class="relative flex min-h-0 flex-1 flex-col" data-pane>
      <Bar inset="panel" title="Changes" />
      <PanelBody sections>
        <CardList label="Changes"><EmptyState scale="row" text="No changes" /></CardList>
      </PanelBody>
    </div>
  </Island>
</Story>

<Story name="Narrow" asChild>
  <Island class="h-[480px] w-[260px]">
    <div class="relative flex min-h-0 flex-1 flex-col" data-pane>
      <Bar inset="panel" title="Changes" />
      <PanelBody sections>{@render changes()}</PanelBody>
    </div>
  </Island>
</Story>
