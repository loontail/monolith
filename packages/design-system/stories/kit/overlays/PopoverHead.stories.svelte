<script module lang="ts">
  // Popover.Head: the head of a step of a popover: its name, the way back to the step before
  // (`onback`), and what else belongs to the step at the right (`right`), before which a long name
  // gives way. The way back under the pointer and pressed; a name that does not fit.
  import { defineMeta } from '@storybook/svelte-vite';
  import Button from '../../../src/Button.svelte';
  import { File, Folder, Git, Globe } from '../../../src/icons';
  import * as Menu from '../../../src/menu/menu';
  import * as PickList from '../../../src/pick-list-parts';
  import * as Popover from '../../../src/popover-parts';
  import PopoverHead from '../../../src/PopoverHead.svelte';
  import type { PopoverHeadProps } from '../../../src/types';
  import Force from './parts/Force.svelte';
  import Live from './parts/Live.svelte';

  const LONG = 'C:/work/atlas/crates/runtime/src/session/lifecycle/resize_callers_of_the_terminal.rs';
  const nothing = () => undefined;

  const { Story } = defineMeta({
    title: 'Kit/Overlays/PopoverHead',
    component: PopoverHead,
    render: template,
    args: { title: 'File', onback: nothing },
    argTypes: { onback: { control: false }, right: { control: false } },
  });
</script>

{#snippet template(args: PopoverHeadProps)}
  <Popover.Root open>
    <Popover.Trigger>
      {#snippet child({ props })}<Button {...props} variant="ghost">+ menu</Button>{/snippet}
    </Popover.Trigger>
    <Popover.Content width={300} label={args.title}>
      <PopoverHead {...args} />
      <PickList.Root label={args.title}>
        <PickList.List>
          <PickList.Item value="a" label="session.rs" file={{ name: 'session.rs' }} onselect={nothing} />
          <PickList.Item value="b" label="lib.rs" file={{ name: 'lib.rs' }} onselect={nothing} />
        </PickList.List>
      </PickList.Root>
    </Popover.Content>
  </Popover.Root>
{/snippet}

<Story name="Playground" />

<!-- A first step: its name alone, no way back. -->
<Story name="Name alone" args={{ title: 'Open', onback: undefined }} />

<!-- The + menu's two steps: the first lists, the second has its way back and the project at its right.
     Press File, then the way back. -->
<Story name="Steps" asChild>
  <Live value={{ step: 'file' as 'root' | 'file', project: 'atlas' as string | null }}>
    {#snippet children(s)}
      <Popover.Root open>
        <Popover.Trigger>
          {#snippet child({ props })}<Button {...props} variant="ghost">+ menu</Button>{/snippet}
        </Popover.Trigger>
        <Popover.Content width={s.step === 'root' ? 200 : 330} label="Open">
          {#if s.step === 'root'}
            <PickList.Root label="Open">
              <PickList.List>
                <PickList.Item
                  value="file"
                  label="File"
                  icon={File}
                  more
                  onselect={() => (s.step = 'file')}
                />
                <PickList.Item value="git" label="Git" icon={Git} more onselect={nothing} />
                <PickList.Item value="web" label="Browser" icon={Globe} onselect={nothing} />
              </PickList.List>
            </PickList.Root>
          {:else}
            <Popover.Head title="File" onback={() => (s.step = 'root')}>
              {#snippet right()}
                <Menu.Root kind="pick">
                  <Menu.Trigger>
                    {#snippet child({ props })}<Button
                        {...props}
                        variant="ghost"
                        size="strip"
                        chevron
                        corner="sm"
                        class="min-w-0 shrink"
                      >
                        <span class="truncate">{s.project}</span>
                      </Button>{/snippet}
                  </Menu.Trigger>
                  <Menu.Content align="end" label="Project">
                    <Menu.Picks bind:value={s.project} label="Project">
                      <Menu.Pick value="atlas" icon={Folder}>atlas</Menu.Pick>
                      <Menu.Pick value="billing-api" icon={Folder}>billing-api</Menu.Pick>
                      <Menu.Pick value={LONG} icon={Folder}>{LONG}</Menu.Pick>
                    </Menu.Picks>
                  </Menu.Content>
                </Menu.Root>
              {/snippet}
            </Popover.Head>
            <PickList.Root label="Find a file">
              <PickList.Field placeholder="Find a file" />
              <PickList.List>
                <PickList.Item
                  value="a"
                  label="session.rs"
                  file={{ name: 'session.rs' }}
                  onselect={nothing}
                />
              </PickList.List>
            </PickList.Root>
          {/if}
        </Popover.Content>
      </Popover.Root>
    {/snippet}
  </Live>
</Story>

<!-- The way back at rest, under the pointer (File), and pressed (Folder). -->
<Story name="Way back, hover and pressed" asChild>
  <Force rows={{ File: ['hover'], Folder: ['hover', 'active'] }}>
    <Popover.Root open>
      <Popover.Trigger>
        {#snippet child({ props })}<Button {...props} variant="ghost">+ menu</Button>{/snippet}
      </Popover.Trigger>
      <Popover.Content width={240} label="Heads">
        <Popover.Head title="Rest" onback={nothing} />
        <Popover.Head title="File" onback={nothing} />
        <Popover.Head title="Folder" onback={nothing} />
      </Popover.Content>
    </Popover.Root>
  </Force>
</Story>

<!-- A long name gives way to what stands at its right, and is cut with its tooltip. -->
<Story name="Long words" asChild>
  <Popover.Root open>
    <Popover.Trigger>
      {#snippet child({ props })}<Button {...props} variant="ghost">Long</Button>{/snippet}
    </Popover.Trigger>
    <Popover.Content width={300} label="Long">
      <Popover.Head title={LONG} onback={nothing}>
        {#snippet right()}<Button variant="ghost" size="strip" chevron corner="sm">atlas</Button>{/snippet}
      </Popover.Head>
      <Popover.Head title={LONG} />
    </Popover.Content>
  </Popover.Root>
</Story>
