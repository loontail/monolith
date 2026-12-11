<script lang="ts">
  // Menus of both kinds (menu.dom.test.ts). `wrong` puts an action into a menu that only picks.
  import Button from '../Button.svelte';
  import * as Menu from '../menu/menu';

  type Props = {
    log: (what: string) => void;
    wrong?: 'item' | 'toggle' | 'stepper' | null;
    decides?: boolean;
    open?: boolean;
    models?: readonly (readonly [string, string])[];
    model?: string | null;
  };

  let {
    log,
    wrong = null,
    decides = false,
    open = $bindable(false),
    models = [],
    model = $bindable(null),
  }: Props = $props();

  let value = $state('work');
  let on = $state(false);
  let zoom = $state(100);
</script>

<Menu.Root kind="pick" bind:open>
  <Menu.Trigger>
    {#snippet child({ props })}<Button {...props} id="pick">Account: {value}</Button>{/snippet}
  </Menu.Trigger>
  <Menu.Content width={344}>
    <Menu.Label>Account</Menu.Label>
    {#if decides}
      <Menu.Picks {value} onchange={(to) => log(`asked ${to}`)}>{@render rows()}</Menu.Picks>
    {:else}
      <Menu.Picks bind:value>{@render rows()}</Menu.Picks>
    {/if}
    {#if wrong === 'item'}<Menu.Item onselect={() => undefined}>Delete</Menu.Item>{/if}
    {#if wrong === 'toggle'}<Menu.Toggle checked>Wrap</Menu.Toggle>{/if}
    {#if wrong === 'stepper'}
      <Menu.Stepper
        label="Zoom"
        value="100%"
        less="Smaller"
        more="Larger"
        onless={() => undefined}
        onmore={() => undefined}
      />
    {/if}
    <Menu.Loading />
    <Menu.Failed text="The rest could not be read" onretry={() => log('retry')} />
    <Menu.Divider />
    <Menu.Add onselect={() => log('add')}>Link an AI account</Menu.Add>
  </Menu.Content>
</Menu.Root>

{#snippet rows()}
  <Menu.Pick value="work" detail="Limit until 21:00" tone="attention" onselect={() => log('work')}>
    Claude Work
  </Menu.Pick>
  <Menu.Pick value="personal" mark="needsYou" onselect={() => log('personal')}>Claude Personal</Menu.Pick>
  <Menu.Pick value="off" why="Off for Claude Work chats">Claude Client</Menu.Pick>
  <Menu.Pick value="busy" busy>Claude Shared</Menu.Pick>
  <Menu.Pick value="side" detail="Signing in" tone="attention" working onselect={() => log('side')}>
    Claude Side
  </Menu.Pick>
{/snippet}

<Menu.Root kind="pick">
  <Menu.Trigger id="plain">
    {#snippet child({ props })}<Button {...props}>Model</Button>{/snippet}
  </Menu.Trigger>
  <Menu.Content>
    {#if models.length === 0}
      <Menu.Empty />
    {:else}
      <Menu.Picks bind:value={model} label="Model">
        {#each models as [value, label] (value)}
          <Menu.Pick {value} onselect={() => log(`model ${value}`)}>{label}</Menu.Pick>
        {/each}
      </Menu.Picks>
    {/if}
  </Menu.Content>
</Menu.Root>

<Menu.Root kind="action">
  <Menu.Trigger>
    {#snippet child({ props })}<Button {...props} id="action">More</Button>{/snippet}
  </Menu.Trigger>
  <Menu.Content label="More">
    <Menu.Item keys="Ctrl F" onselect={() => log('find')}>Find in page</Menu.Item>
    <Menu.Stepper
      label="Zoom"
      value="{zoom}%"
      less="Smaller"
      more="Larger"
      onless={() => (zoom -= 10)}
      onmore={() => (zoom += 10)}
      reset={zoom === 100 ? undefined : { label: 'Reset zoom', onselect: () => (zoom = 100) }}
    />
    <Menu.Toggle bind:checked={on}>Word wrap</Menu.Toggle>
    <Menu.Item disabled onselect={() => log('never')}>Disabled</Menu.Item>
    <Menu.Sub>
      <Menu.SubTrigger>Ignore</Menu.SubTrigger>
      <Menu.SubContent label="Ignore">
        <Menu.Item onselect={() => log('ignore file')}>This file</Menu.Item>
        <Menu.Item onselect={() => log('ignore folder')}>This folder</Menu.Item>
      </Menu.SubContent>
    </Menu.Sub>
    <Menu.Item danger onselect={(_, user) => log(user.isTrusted ? 'delete by the user' : 'delete')}>
      Delete…
    </Menu.Item>
  </Menu.Content>
</Menu.Root>
