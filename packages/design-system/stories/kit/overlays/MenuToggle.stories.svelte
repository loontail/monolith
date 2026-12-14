<script module lang="ts">
  // Menu.Toggle: a row that is on or off. With a check while it is on (a menu of actions), or a
  // switch at its end (`look="switch"`, which a menu that picks may hold too). A switch picked on
  // that cannot be on here (`held`: off, a dot in its thumb, it still acts); off with its reason; at
  // work; one that leaves the menu open (`stay`); one whose icon alone is amber; keys.
  import { defineMeta } from '@storybook/svelte-vite';
  import IconButton from '../../../src/IconButton.svelte';
  import { Ellipsis, ShieldOff, TextWrap, Workflow } from '../../../src/icons';
  import * as Menu from '../../../src/menu/menu';
  import MenuToggle from '../../../src/menu/MenuToggle.svelte';
  import type { MenuToggleProps } from '../../../src/types';
  import Force from './parts/Force.svelte';

  type Args = Omit<MenuToggleProps, 'children'> & { label: string };

  const { Story } = defineMeta({
    title: 'Kit/Overlays/MenuToggle',
    component: MenuToggle,
    render: template,
    args: { label: 'Word wrap', icon: TextWrap, checked: true, keys: 'Alt Z', look: 'check' },
    argTypes: {
      label: { control: 'text', description: 'The words (the `children` snippet).' },
      look: { control: 'inline-radio', options: ['check', 'switch'] },
      detail: { control: 'text' },
      why: { control: 'text' },
      tip: { control: 'text' },
      keys: { control: 'text' },
      icon: { control: false },
      file: { control: false },
      leading: { control: false },
      onchange: { control: false },
    },
  });
</script>

{#snippet template({ label, ...args }: Args)}
  <Menu.Root kind="action" open>
    <Menu.Trigger>
      {#snippet child({ props })}<IconButton {...props} label="View" icon={Ellipsis} />{/snippet}
    </Menu.Trigger>
    <Menu.Content width={320}>
      <MenuToggle {...args}>{label}</MenuToggle>
    </Menu.Content>
  </Menu.Root>
{/snippet}

<Story name="Playground" />

<Story
  name="Switch"
  args={{
    label: 'Ultracode',
    icon: Workflow,
    look: 'switch',
    keys: undefined,
    detail: 'Plans big tasks as workflows',
  }}
/>

<!-- Checks: on and off, lit and pressed, off with a reason, at work, amber. -->
<Story name="Checks" asChild>
  <Force rows={{ 'Lit, on': ['lit', 'hover'], 'Pressed, off': ['lit', 'hover', 'active'] }}>
    <Menu.Root kind="action" open>
      <Menu.Trigger>
        {#snippet child({ props })}<IconButton {...props} label="View" icon={Ellipsis} />{/snippet}
      </Menu.Trigger>
      <Menu.Content width={380}>
        <Menu.Toggle checked keys="Alt Z">On</Menu.Toggle>
        <Menu.Toggle>Off</Menu.Toggle>
        <Menu.Toggle checked>Lit, on</Menu.Toggle>
        <Menu.Toggle>Pressed, off</Menu.Toggle>
        <Menu.Toggle checked why="Set by your organization">Off with a reason</Menu.Toggle>
        <Menu.Toggle checked busy>Busy</Menu.Toggle>
        <Menu.Toggle icon={ShieldOff} iconAttention checked>Skip hooks</Menu.Toggle>
      </Menu.Content>
    </Menu.Root>
  </Force>
</Story>

<!-- Switches: on, off, held (picked, not available here), off with a reason, lit; one that leaves the
     menu open. -->
<Story name="Switches" asChild>
  <Force rows={{ 'Stays open': ['lit', 'hover'] }}>
    <Menu.Root kind="action" open>
      <Menu.Trigger>
        {#snippet child({ props })}<IconButton {...props} label="View" icon={Ellipsis} />{/snippet}
      </Menu.Trigger>
      <Menu.Content width={380}>
        <Menu.Toggle
          look="switch"
          icon={Workflow}
          checked
          detail="Plans big tasks as workflows · needs Extra high"
        >
          Ultracode
        </Menu.Toggle>
        <Menu.Toggle look="switch" icon={Workflow} detail="Off">Ultracode</Menu.Toggle>
        <Menu.Toggle
          look="switch"
          icon={Workflow}
          held
          tip="Picked, but not available for this model. Click to take the pick back"
          detail="Held: picked, not available here"
        >
          Ultracode
        </Menu.Toggle>
        <Menu.Toggle
          look="switch"
          icon={Workflow}
          why="Not available for this model"
          detail="Off with a reason"
        >
          Ultracode
        </Menu.Toggle>
        <Menu.Toggle look="switch" stay checked>Stays open</Menu.Toggle>
      </Menu.Content>
    </Menu.Root>
  </Force>
</Story>

<!-- A switch stands in a menu that picks, under its picks. -->
<Story name="In a menu that picks" asChild>
  <Menu.Root kind="pick" open>
    <Menu.Trigger>
      {#snippet child({ props })}<IconButton {...props} label="Model" icon={Ellipsis} />{/snippet}
    </Menu.Trigger>
    <Menu.Content width={320}>
      <Menu.Picks value="opus" label="Model">
        <Menu.Pick value="opus">Opus 5.5</Menu.Pick>
        <Menu.Pick value="sonnet">Sonnet 5.5</Menu.Pick>
      </Menu.Picks>
      <Menu.Divider />
      <Menu.Toggle look="switch" icon={Workflow} checked detail="Plans big tasks as workflows">
        Ultracode
      </Menu.Toggle>
    </Menu.Content>
  </Menu.Root>
</Story>
