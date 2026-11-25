<script lang="ts">
  // What may not stand in another (rows.test.ts, overlays.dom.test.ts), and fields in layers of a row.
  import Button from '../Button.svelte';
  import Dialog from '../Dialog.svelte';
  import Field from '../Field.svelte';
  import IconButton from '../IconButton.svelte';
  import { X } from '../icons';
  import Input from '../Input.svelte';
  import ItemRow from '../ItemRow.svelte';
  import * as Menu from '../menu/menu';
  import NavRow from '../NavRow.svelte';
  import * as Popover from '../popover-parts';
  import SettingRow from '../SettingRow.svelte';
  import Switch from '../Switch.svelte';

  type Props = {
    inner: 'dialog' | 'item' | 'nav' | 'setting' | 'field' | 'plain' | 'layers';
  };

  let { inner }: Props = $props();

  const nothing = () => undefined;
</script>

{#snippet stop()}<IconButton label="Stop" icon={X} onclick={nothing} />{/snippet}

{#if inner === 'dialog'}
  <Popover.Root open>
    <Popover.Content label="Outer">
      <Dialog open title="Inner" onclose={nothing}><p>Text</p></Dialog>
    </Popover.Content>
  </Popover.Root>
{:else if inner === 'item'}
  <ItemRow title="One" trailing={stop} onclick={nothing} />
{:else if inner === 'nav'}
  <NavRow label="One" trailing={stop} onclick={nothing} />
{:else if inner === 'setting'}
  <SettingRow label="One" onclick={nothing}><Switch checked /></SettingRow>
{:else if inner === 'field'}
  <Button><Input aria-label="Inner" /></Button>
{:else if inner === 'plain'}
  <ItemRow title="One" trailing={stop} />
  <SettingRow label="One"><Switch checked /></SettingRow>
{:else}
  <SettingRow label="Row">
    <Field label="In the row">
      {#snippet children({ id })}<Input {id} />{/snippet}
    </Field>
    <Popover.Root open>
      <Popover.Content label="Popover">
        <Field label="In the popover">
          {#snippet children({ id })}<Input {id} />{/snippet}
        </Field>
        <Input id="loose" aria-label="Loose" />
        <Switch id="switch" checked label="Own" />
      </Popover.Content>
    </Popover.Root>
    <Dialog open title="Dialog" onclose={nothing}>
      <Field label="In the dialog">
        {#snippet children({ id })}<Input {id} />{/snippet}
      </Field>
      <Menu.Root kind="action" open>
        <Menu.Content label="Menu"><Menu.Item onselect={nothing}>One</Menu.Item></Menu.Content>
      </Menu.Root>
    </Dialog>
  </SettingRow>
{/if}
