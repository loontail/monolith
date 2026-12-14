<script lang="ts">
  // What opens something, each with its chevron (chevrons.dom.test.ts): a select, a button and a
  // plate that open a menu, a step of a path that opens a popover, the chevron of a split button, a
  // disclosure.
  import Button from '../Button.svelte';
  import Crumb from '../Crumb.svelte';
  import { Check } from '../icons';
  import * as Menu from '../menu/menu';
  import Plate from '../Plate.svelte';
  import * as Popover from '../popover-parts';
  import Select from '../Select.svelte';
  import SplitButton from '../SplitButton.svelte';
  import StateView from '../StateView.svelte';

  let value = $state<'one' | 'two'>('one');
  const items = [
    { value: 'one' as const, label: 'One' },
    { value: 'two' as const, label: 'Two' },
  ];
</script>

<Select id="select" label="Choice" bind:value {items} />

<Menu.Root kind="action">
  <Menu.Trigger>
    {#snippet child({ props })}<Button {...props} id="button" chevron>More</Button>{/snippet}
  </Menu.Trigger>
  <Menu.Content>
    <Menu.Item onselect={() => undefined}>Find</Menu.Item>
  </Menu.Content>
</Menu.Root>

<Menu.Root kind="pick">
  <Menu.Trigger>
    {#snippet child({ props })}<Plate {...props} id="plate" chevron>Model</Plate>{/snippet}
  </Menu.Trigger>
  <Menu.Content>
    <Menu.Picks bind:value>
      <Menu.Pick value="one">One</Menu.Pick>
      <Menu.Pick value="two">Two</Menu.Pick>
    </Menu.Picks>
  </Menu.Content>
</Menu.Root>

<Popover.Root>
  <Popover.Trigger>
    {#snippet child({ props })}<Crumb {...props} id="crumb" text="main" chevron />{/snippet}
  </Popover.Trigger>
  <Popover.Content label="Branches" pad="info">Branches</Popover.Content>
</Popover.Root>

<SplitButton icon={Check} label="Commit" more="Commit and more" onclick={() => undefined}>
  {#snippet menu()}
    <Menu.Content>
      <Menu.Picks bind:value>
        <Menu.Pick value="one">Commit</Menu.Pick>
        <Menu.Pick value="two">Commit and push</Menu.Pick>
      </Menu.Picks>
    </Menu.Content>
  {/snippet}
</SplitButton>

<StateView of="error" text="It failed" details="The whole of what failed" />
