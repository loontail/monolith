<script module lang="ts">
  // Popover.Action: a row of a popover that does something, drawn as a menu's row. At its end what
  // it is set to (`value`), else the chevron of a next step with how many that holds (`more`,
  // `count`), or its switch (`on`). One that is set may end in a × that takes it out (`clear`), lit
  // with the row. Its states: under the pointer, pressed, the keys' focus, off; words that do not fit.
  import { defineMeta } from '@storybook/svelte-vite';
  import Button from '../../../src/Button.svelte';
  import { Copy, FolderOpen, GitBranch, Tag, TextWrap, User } from '../../../src/icons';
  import * as Popover from '../../../src/popover-parts';
  import PopoverAction from '../../../src/PopoverAction.svelte';
  import type { PopoverActionProps } from '../../../src/types';
  import Force from './parts/Force.svelte';
  import Live from './parts/Live.svelte';

  const LONG = 'C:/work/atlas/crates/runtime/src/session/lifecycle/resize_callers_of_the_terminal.rs';
  const nothing = () => undefined;

  const { Story } = defineMeta({
    title: 'Kit/Overlays/PopoverAction',
    component: PopoverAction,
    render: template,
    args: { label: 'Author', icon: User, value: 'Kim', onclick: nothing },
    argTypes: {
      value: { control: 'text' },
      count: { control: 'text' },
      why: { control: 'text' },
      icon: { control: false },
      clear: { control: false },
      onclick: { control: false },
    },
  });
</script>

{#snippet template(args: PopoverActionProps)}
  <Popover.Root open>
    <Popover.Trigger>
      {#snippet child({ props })}<Button {...props} variant="ghost" chevron>Filters</Button>{/snippet}
    </Popover.Trigger>
    <Popover.Content width={280} label="Filters">
      <div class="grid" role="group" aria-label="Filters">
        <PopoverAction {...args} />
        <Popover.Action icon={GitBranch} label="Branch" more count="12" onclick={nothing} />
      </div>
    </Popover.Content>
  </Popover.Root>
{/snippet}

<Story name="Playground" />

<Story name="A next step" args={{ label: 'Tags', icon: Tag, value: undefined, more: true, count: '12' }} />

<Story name="A switch" args={{ label: 'Word wrap', icon: TextWrap, value: undefined, on: true }} />

<!-- Set, with the × that takes it out; the × goes once nothing is set. -->
<Story name="Clear" asChild>
  <Live value={{ author: 'Kim' }}>
    {#snippet children(s)}
      <Popover.Root open>
        <Popover.Trigger>
          {#snippet child({ props })}<Button {...props} variant="ghost" chevron>Filters</Button>{/snippet}
        </Popover.Trigger>
        <Popover.Content width={280} label="Filters">
          <div class="grid" role="group" aria-label="Filters">
            <Popover.Action
              icon={User}
              label="Author"
              value={s.author}
              more
              onclick={() => (s.author = 'Kim')}
              clear={{ label: 'Clear the author', onclick: () => (s.author = '') }}
            />
            <Popover.Action icon={GitBranch} label="Branch" more count="12" onclick={nothing} />
          </div>
        </Popover.Content>
      </Popover.Root>
    {/snippet}
  </Live>
</Story>

<!-- Under the keys (the first row has the focus as it opens), at rest, under the pointer, pressed, off;
     each kind at its end. -->
<Story name="States" asChild>
  <Force keys>
    <Popover.Root open>
      <Popover.Trigger>
        {#snippet child({ props })}<Button {...props} variant="ghost" chevron>Filters</Button>{/snippet}
      </Popover.Trigger>
      <Popover.Content width={300} label="States">
        <div class="grid" role="group" aria-label="States">
          <Popover.Action icon={Copy} label="Keys (it has the focus)" onclick={nothing} />
          <Popover.Action icon={Copy} label="Rest" onclick={nothing} />
          <Popover.Action icon={Copy} label="Hover" onclick={nothing} data-force="hover" />
          <Popover.Action icon={Copy} label="Pressed" onclick={nothing} data-force="hover active" />
          <Popover.Action icon={Copy} label="Off" onclick={nothing} disabled />
          <Popover.Action
            icon={FolderOpen}
            label="Off with a reason"
            why="Not on this computer"
            onclick={nothing}
          />
          <Popover.Line />
          <Popover.Action icon={User} label="Set" value="Kim" onclick={nothing} />
          <Popover.Action
            icon={User}
            label="Set, with its ×"
            value="Kim"
            onclick={nothing}
            clear={{ label: 'Clear', onclick: nothing }}
          />
          <Popover.Action icon={Tag} label="Next step" more count="12" onclick={nothing} />
          <Popover.Action icon={TextWrap} label="Switch on" on onclick={nothing} />
          <Popover.Action icon={TextWrap} label="Switch off" on={false} onclick={nothing} />
        </div>
      </Popover.Content>
    </Popover.Root>
  </Force>
</Story>

<Story name="Long words" asChild>
  <Popover.Root open>
    <Popover.Trigger>
      {#snippet child({ props })}<Button {...props} variant="ghost" chevron>Filters</Button>{/snippet}
    </Popover.Trigger>
    <Popover.Content width={260} label="Long">
      <div class="grid" role="group" aria-label="Long">
        <Popover.Action icon={FolderOpen} label={LONG} onclick={nothing} />
        <Popover.Action
          icon={User}
          label="Author"
          value={LONG}
          onclick={nothing}
          clear={{ label: 'Clear', onclick: nothing }}
        />
        <Popover.Action icon={Tag} label={LONG} more count="1200" onclick={nothing} />
      </div>
    </Popover.Content>
  </Popover.Root>
</Story>
