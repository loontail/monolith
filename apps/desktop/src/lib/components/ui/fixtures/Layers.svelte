<script lang="ts">
  // Every layer over a chat (overlays.dom.test.ts): a window, a dialog over it, a menu and a popover.
  // The chat counts the Esc that reach it; those of an overlay (`data-own-esc`) are not its own.
  import Button from '../Button.svelte';
  import Dialog from '../Dialog.svelte';
  import * as Menu from '../menu/menu';
  import * as ContextMenu from '../menu/context-menu';
  import NavRow from '../NavRow.svelte';
  import * as PickList from '../pick-list-parts';
  import * as Popover from '../popover-parts';
  import type { CloseReason } from '../types';
  import Window from '../Window.svelte';

  type Props = {
    log: (what: string) => void;
  };

  let { log }: Props = $props();

  let menu = $state(false);
  let popover = $state(false);
  let context = $state(false);
  let dialog = $state(false);
  let settings = $state(false);
  let search = $state(false);

  function key(e: KeyboardEvent) {
    // The shell's keys: they work over whatever is open.
    if (e.ctrlKey && e.key === 'k') search = true;
    if (e.ctrlKey && e.key === ',') settings = true;
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    if (e.target instanceof Element && e.target.closest('[data-own-esc]')) return;
    log('chat');
  }

  const closed = (what: string) => (reason: CloseReason) => {
    log(`${what} ${reason}`);
    if (what === 'dialog') dialog = false;
    else if (what === 'search') search = false;
    else settings = false;
  };
</script>

<svelte:window onkeydown={key} />

<button id="outside" type="button">outside</button>
<Button id="open-settings" onclick={() => (settings = true)}>Settings</Button>
<Button id="open-dialog" onclick={() => (dialog = true)}>Dialog</Button>

<Menu.Root kind="action" bind:open={menu}>
  <Menu.Trigger>
    {#snippet child({ props })}<Button {...props} id="menu-trigger">Menu</Button>{/snippet}
  </Menu.Trigger>
  <Menu.Content label="Menu">
    <Menu.Item onselect={() => log('one')}>One</Menu.Item>
    <Menu.Item onselect={() => (dialog = true)}>Dialog…</Menu.Item>
  </Menu.Content>
</Menu.Root>

<Popover.Root bind:open={popover}>
  <Popover.Trigger>
    {#snippet child({ props })}<Button {...props} id="popover-trigger">Popover</Button>{/snippet}
  </Popover.Trigger>
  <Popover.Content label="Popover" width={200}>
    <Button id="in-popover" onclick={() => (dialog = true)}>In it</Button>
    <ContextMenu.Root>
      <ContextMenu.Trigger>
        {#snippet child({ props })}<div {...props} id="in-popover-row">Row</div>{/snippet}
      </ContextMenu.Trigger>
      <ContextMenu.Content label="Inner row">
        <ContextMenu.Item onselect={() => log('open')}>Open</ContextMenu.Item>
      </ContextMenu.Content>
    </ContextMenu.Root>
  </Popover.Content>
</Popover.Root>

<ContextMenu.Root bind:open={context}>
  <ContextMenu.Trigger>
    {#snippet child({ props })}<div {...props} id="context-trigger">Row</div>{/snippet}
  </ContextMenu.Trigger>
  <ContextMenu.Content label="Row">
    <ContextMenu.Item onselect={() => log('open')}>Open</ContextMenu.Item>
    <ContextMenu.Item danger onselect={() => (dialog = true)}>Delete…</ContextMenu.Item>
  </ContextMenu.Content>
</ContextMenu.Root>

<Window bind:open={settings} title="Settings" label="Settings" onclose={closed('settings')}>
  {#snippet nav()}<NavRow label="General" selected onclick={() => undefined} />{/snippet}
  <Button id="in-settings" onclick={() => (dialog = true)}>Inner dialog</Button>
</Window>

<Dialog open={search} title="Search" placement="top" onclose={closed('search')}>
  <PickList.Root label="Search">
    <PickList.Field placeholder="Search" />
    <PickList.List><PickList.Empty /></PickList.List>
  </PickList.Root>
</Dialog>

<Dialog open={dialog} title="Dialog" onclose={closed('dialog')}>
  <Menu.Root kind="pick">
    <Menu.Trigger>
      {#snippet child({ props })}<Button {...props} id="dialog-menu">Pick</Button>{/snippet}
    </Menu.Trigger>
    <Menu.Content label="Pick">
      <Menu.Picks value="a" label="Pick"><Menu.Pick value="a">A</Menu.Pick></Menu.Picks>
    </Menu.Content>
  </Menu.Root>
  {#snippet actions()}
    <Button variant="ghost" data-safe onclick={() => closed('dialog')('button')}>Cancel</Button>
    <Button variant="primary">Go</Button>
  {/snippet}
</Dialog>
