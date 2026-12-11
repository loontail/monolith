<script module lang="ts">
  // PageBody: a page in the centre, one column as wide as it says (`width`), centred, scrolling
  // whole. The Inbox's 720; a settings page's narrower column; long content; a window narrower than
  // its column, which then takes the room there is.
  import { defineMeta } from '@storybook/svelte-vite';
  import Button from '../../../src/Button.svelte';
  import CardList from '../../../src/CardList.svelte';
  import Island from '../../../src/Island.svelte';
  import ItemRow from '../../../src/ItemRow.svelte';
  import PageBody from '../../../src/PageBody.svelte';

  const nothing = () => undefined;

  const { Story } = defineMeta({
    title: 'Kit/Containers & feedback/PageBody',
    component: PageBody,
    render: template,
    args: { width: 720, rows: 3, room: 1000 },
    argTypes: {
      width: { control: { type: 'range', min: 320, max: 960, step: 20 } },
      rows: { control: { type: 'range', min: 0, max: 30 }, description: 'Rows of a card (story only).' },
      room: { control: { type: 'range', min: 320, max: 1060 }, description: 'The island (story only).' },
    },
    parameters: { frame: 'frame' },
  });
</script>

{#snippet template({ width, rows, room }: { width: number; rows: number; room: number })}
  <Island class="h-[560px] outline-1 outline-line outline-dashed" style="width: {room}px">
    <PageBody {width}>
      <h3 class="text-page">Inbox</h3>
      <CardList label="Needs you" density="page">
        <ItemRow
          mark="needsYou"
          title="Run cargo test -p bridge?"
          detail="Review hook responses"
          onclick={nothing}
        />
        <ItemRow
          mark="needsYou"
          title="Two questions about currency"
          detail="Invoice rounding"
          onclick={nothing}
        />
      </CardList>
      <CardList label="Running" density="page">
        {#snippet action()}<Button variant="ghost" size="sm">Stop all</Button>{/snippet}
        {#each Array.from({ length: rows }, (_, i) => i + 1) as n (n)}
          <ItemRow mark="working" title="Agent {n}" detail="atlas" value="{n * 31}k" onclick={nothing} />
        {/each}
      </CardList>
    </PageBody>
  </Island>
{/snippet}

<Story name="Playground" />

<Story name="Settings column" args={{ width: 560 }} />

<Story name="Long, scrolls" args={{ rows: 24 }} />

<Story name="Narrow window" args={{ room: 420 }} />
