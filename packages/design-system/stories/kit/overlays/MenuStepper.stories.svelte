<script module lang="ts">
  // Menu.Stepper: a value that goes up and down while the menu stays open (the browser's zoom). Its
  // value may be a button that puts it back (`reset`); Left and Right step on the row, Enter puts it
  // back. Off; lit by the keys; a name that does not fit.
  import { defineMeta } from '@storybook/svelte-vite';
  import IconButton from '../../../src/IconButton.svelte';
  import { Ellipsis } from '../../../src/icons';
  import * as Menu from '../../../src/menu/menu';
  import MenuStepper from '../../../src/menu/MenuStepper.svelte';
  import type { MenuStepperProps } from '../../../src/types';
  import Force from './parts/Force.svelte';
  import Live from './parts/Live.svelte';

  const nothing = () => undefined;

  const { Story } = defineMeta({
    title: 'Kit/Overlays/MenuStepper',
    component: MenuStepper,
    render: template,
    args: { label: 'Zoom', value: '110%', less: 'Smaller', more: 'Larger', onless: nothing, onmore: nothing },
    argTypes: { onless: { control: false }, onmore: { control: false }, reset: { control: false } },
  });
</script>

{#snippet template(args: MenuStepperProps)}
  <Menu.Root kind="action" open>
    <Menu.Trigger>
      {#snippet child({ props })}<IconButton {...props} label="More" icon={Ellipsis} />{/snippet}
    </Menu.Trigger>
    <Menu.Content width={250}>
      <Menu.Item keys="Ctrl F" onselect={nothing}>Find in page</Menu.Item>
      <MenuStepper {...args} />
      <Menu.Divider />
      <Menu.Item onselect={nothing}>Copy address</Menu.Item>
    </Menu.Content>
  </Menu.Root>
{/snippet}

<Story name="Playground" />

<Story name="Off" args={{ disabled: true }} />

<!-- The value is a button that puts it back to 100 %: a click, or Enter on the row. -->
<Story name="With a reset" args={{ reset: { label: 'Reset zoom', onselect: nothing } }} />

<!-- Interactive: the buttons step by 10, the value puts it back. -->
<Story name="Live" asChild>
  <Live value={{ at: 100 }}>
    {#snippet children(zoom)}
      <Menu.Root kind="action" open>
        <Menu.Trigger>
          {#snippet child({ props })}<IconButton {...props} label="More" icon={Ellipsis} />{/snippet}
        </Menu.Trigger>
        <Menu.Content width={250}>
          <Menu.Stepper
            label="Zoom"
            value="{zoom.at}%"
            less="Smaller"
            more="Larger"
            onless={() => (zoom.at -= 10)}
            onmore={() => (zoom.at += 10)}
            reset={zoom.at === 100 ? undefined : { label: 'Reset zoom', onselect: () => (zoom.at = 100) }}
          />
        </Menu.Content>
      </Menu.Root>
    {/snippet}
  </Live>
</Story>

<!-- Lit by the keys; a name that does not fit is cut. -->
<Story name="Lit and long" asChild>
  <Force rows={{ 'Text size of': ['lit', 'focus-visible'] }} keys>
    <Menu.Root kind="action" open>
      <Menu.Trigger>
        {#snippet child({ props })}<IconButton {...props} label="More" icon={Ellipsis} />{/snippet}
      </Menu.Trigger>
      <Menu.Content width={230}>
        <Menu.Stepper
          label="Text size of the terminal and of the editor"
          value="14"
          less="Smaller"
          more="Larger"
          onless={nothing}
          onmore={nothing}
        />
      </Menu.Content>
    </Menu.Root>
  </Force>
</Story>
