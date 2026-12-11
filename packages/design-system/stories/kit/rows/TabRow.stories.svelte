<script module lang="ts">
  // TabRow: tabs in a row without a look of their own: Tabs and Chips give it theirs (`look`) and what
  // each tab shows (`children`). The arrows, Home and End move to a tab and choose it, passing one off
  // with a reason; Space, Enter and a click choose too. Shown with a plain look of the story's own,
  // with words and icons, a tab off and one with a reason, and the ring inside (`inset`) or out.
  import { defineMeta } from '@storybook/svelte-vite';
  import { cn } from '../../../src/base/utils';
  import { Columns2, List, Table } from '../../../src/icons';
  import TabRow from '../../../src/TabRow.svelte';
  import type { Choice } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const ITEMS: readonly Choice[] = [
    { value: 'list', label: 'List', icon: List },
    { value: 'split', label: 'Side by side', icon: Columns2 },
    { value: 'rows', label: 'Rows', icon: Table, why: 'Only for text files' },
    { value: 'off', label: 'Off', disabled: true },
  ];
  let chosen = $state('list');

  /** A plain look: a plate under the chosen tab. */
  const plate = (value: string | undefined) => (item: Choice) =>
    cn(
      'flex h-control-sm items-center gap-1.5 rounded-sm px-2.5 text-row',
      item.value === value ? 'bg-selected text-fg' : 'text-muted over:text-fg',
    );

  /** The story's own args: the props a look does not set. */
  interface Args {
    label: string;
    items: readonly Choice[];
    value: string | undefined;
    controls: string | undefined;
    inset?: boolean;
  }

  const { Story } = defineMeta({
    title: 'Kit/Rows & lists/TabRow',
    component: TabRow,
    render: template,
    args: { label: 'Layout', items: ITEMS, value: 'list', controls: undefined, inset: false },
    argTypes: {
      value: { control: 'select', options: ITEMS.map((i) => i.value) },
      inset: { control: 'boolean' },
    },
  });
</script>

{#snippet tab(item: Choice)}
  {#if item.icon}<item.icon size={14} />{/if}{item.label}
{/snippet}

{#snippet template(args: Args)}
  <TabRow {...args} choose={() => undefined} look={plate(args.value)} class="flex gap-1">
    {#snippet children(item)}{@render tab(item)}{/snippet}
  </TabRow>
{/snippet}

<!-- The props as the controls set them, with the story's plain look. -->
<Story name="Playground" />

<!-- It chooses: a click, or the arrows, Home and End once one has the focus. -->
<Story name="Live" asChild>
  <div class="grid gap-3">
    <TabRow
      label="Layout"
      items={ITEMS}
      value={chosen}
      controls={undefined}
      choose={(v) => (chosen = v)}
      look={plate(chosen)}
      class="flex gap-1"
    >
      {#snippet children(item)}{@render tab(item)}{/snippet}
    </TabRow>
    <span class="text-label text-muted">Chosen: {chosen}</span>
  </div>
</Story>

<!-- Each state of a tab that is not chosen, and the ring inside or outside a tab. -->
<Story name="States" asChild>
  <Rows>
    {#each ['hover', 'hover active', 'focus-visible'] as force (force)}
      <Row name={force}>
        <TabRow
          label={force}
          items={ITEMS}
          value="list"
          controls={undefined}
          choose={() => undefined}
          look={plate('list')}
          class="flex gap-1"
          data-force={force}
          data-force-on="[role='tab']:nth-child(2)"
        >
          {#snippet children(item)}{@render tab(item)}{/snippet}
        </TabRow>
      </Row>
    {/each}
    <Row name="ring inside">
      <TabRow
        label="Inset"
        items={ITEMS}
        value="list"
        controls={undefined}
        choose={() => undefined}
        look={plate('list')}
        inset
        class="flex gap-1"
        data-force="focus-visible"
        data-force-on="[role='tab']:first-child"
      >
        {#snippet children(item)}{@render tab(item)}{/snippet}
      </TabRow>
    </Row>
  </Rows>
</Story>
