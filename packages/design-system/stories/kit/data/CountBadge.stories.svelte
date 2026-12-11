<script module lang="ts">
  // CountBadge: how many chats need the user, beside the Inbox. Nothing at 0, "99+" past 99; an
  // amber bead on every ground it stands on.
  import { defineMeta } from '@storybook/svelte-vite';
  import CountBadge from '../../../src/CountBadge.svelte';
  import { Inbox } from '../../../src/icons';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const SURFACES = [
    { name: 'ground', cls: 'surface-ground' },
    { name: 'side', cls: 'surface-side' },
    { name: 'card', cls: 'surface-card' },
    { name: 'selected', cls: 'bg-selected' },
  ];

  const { Story } = defineMeta({
    title: 'Kit/Data & identity/CountBadge',
    component: CountBadge,
    args: { value: 3, label: '3 chats need you' },
    argTypes: { value: { control: { type: 'number', min: 0 } }, label: { control: 'text' } },
  });
</script>

<Story name="Playground" />

<!-- One, two and three figures, past 99 cut to "99+", and none at 0 (the row stays empty). -->
<Story name="Counts" asChild>
  <Rows>
    <Row name="1 to 99">
      {#each [1, 7, 12, 99] as value (value)}<CountBadge {value} label="{value} chats need you" />{/each}
    </Row>
    <Row name="past 99">
      <CountBadge value={100} label="100 chats need you" />
      <CountBadge value={1234} label="1234 chats need you" />
    </Row>
    <Row name="0: nothing"><CountBadge value={0} label="No chat needs you" /></Row>
  </Rows>
</Story>

<!-- Where it stands: beside the Inbox's name, on the side bar, a card, a selected row. -->
<Story name="On every ground" asChild>
  <Rows>
    {#each SURFACES as surface (surface.name)}
      <Row name={surface.name}>
        <span class="flex w-[220px] items-center gap-2 rounded-sm px-2 py-1.5 text-label {surface.cls}">
          <Inbox size={16} class="shrink-0 text-muted" />
          <span class="flex-1">Inbox</span>
          <CountBadge value={4} label="4 chats need you" />
        </span>
      </Row>
    {/each}
  </Rows>
</Story>
