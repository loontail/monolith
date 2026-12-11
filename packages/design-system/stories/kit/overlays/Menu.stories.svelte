<script module lang="ts">
  // Menu: a panel of rows that opens from a button (`Menu.Root`, `Menu.Trigger`, `Menu.Content`).
  // A menu of actions, a menu that only picks; its width, its side and its corner; the words over a
  // group (`Menu.Label`) and the line between groups (`Menu.Divider`); a part that scrolls alone
  // (`Menu.Scroll`) and a long list scrolled to (`maxPicks`); the row that adds (`Menu.Add`); a menu
  // with nothing to pick, one whose rows are on their way, one whose rows could not be read; words
  // that do not fit; a menu at the window's edge; the button that opens it, closed, open and off.
  // Each story opens its menu; a click outside closes it, the button opens it again.
  import { defineMeta } from '@storybook/svelte-vite';
  import AccountAvatar from '../../../src/AccountAvatar.svelte';
  import { AVATAR_COLORS } from '../../../src/base/identity';
  import Button from '../../../src/Button.svelte';
  import IconButton from '../../../src/IconButton.svelte';
  import { Ellipsis, Folder } from '../../../src/icons';
  import * as Menu from '../../../src/menu/menu';
  import MenuContent from '../../../src/menu/MenuContent.svelte';
  import type { MenuContentProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';
  import Force from './parts/Force.svelte';

  const LONG = 'C:/work/atlas/crates/runtime/src/session/lifecycle/resize_callers_of_the_terminal.rs';
  const PROJECTS = ['atlas', 'billing-api', 'infra', 'web-console', 'docs-site', 'mobile', 'search'];
  const nothing = () => undefined;

  type Args = Omit<MenuContentProps, 'children'>;

  const { Story } = defineMeta({
    title: 'Kit/Overlays/Menu',
    component: MenuContent,
    render: template,
    args: { width: 250, side: 'bottom', align: 'start', offset: 6, alignOffset: 0 },
    argTypes: {
      side: { control: 'inline-radio', options: ['bottom', 'top', 'right', 'left'] },
      align: { control: 'inline-radio', options: ['start', 'center', 'end'] },
      width: { control: { type: 'number', min: 160, max: 480, step: 10 } },
      maxPicks: { control: 'number' },
      label: { control: 'text' },
      at: { control: false },
      over: { control: false },
      focusBack: { control: false },
      class: { control: false },
    },
    parameters: {
      covers: ['src/menu/MenuRow.svelte', 'src/menu/MenuRowFrame.svelte'],
    },
  });
</script>

<!-- The button in the middle of the room, so the menu can open to every side. -->
{#snippet template(args: Args)}
  <div class="grid h-[520px] place-items-center">
    <Menu.Root kind="action" open>
      <Menu.Trigger>
        {#snippet child({ props })}<IconButton {...props} label="More" icon={Ellipsis} />{/snippet}
      </Menu.Trigger>
      <Menu.Content {...args}>
        <Menu.Item keys="Ctrl F" onselect={nothing}>Find in page</Menu.Item>
        <Menu.Item onselect={nothing}>Copy address</Menu.Item>
        <Menu.Item onselect={nothing} why="Not for a file">Open in system browser</Menu.Item>
        <Menu.Divider />
        <Menu.Item keys="F12" onselect={nothing}>Developer tools</Menu.Item>
      </Menu.Content>
    </Menu.Root>
  </div>
{/snippet}

<!-- A menu of actions; the controls set its width, side, corner and distance. -->
<Story name="Playground" />

<Story name="Above, at its end" args={{ side: 'top', align: 'end' }} />

<Story name="Beside" args={{ side: 'right', align: 'start' }} />

<!-- Without a width it is as wide as its rows, and never under 200 px. -->
<Story name="As wide as its rows" args={{ width: undefined }} />

<!-- A menu that only picks: it opens on what is picked, which has the check. -->
<Story name="Pick" asChild>
  <Menu.Root kind="pick" open>
    <Menu.Trigger>
      {#snippet child({ props })}<Button {...props} variant="ghost" chevron icon={Folder}>
          atlas
        </Button>{/snippet}
    </Menu.Trigger>
    <Menu.Content width={240} label="Project">
      <Menu.Picks value="atlas">
        {#each PROJECTS.slice(0, 4) as project (project)}
          <Menu.Pick value={project} icon={Folder}>{project}</Menu.Pick>
        {/each}
      </Menu.Picks>
    </Menu.Content>
  </Menu.Root>
</Story>

<!-- Words over each group, a line between groups. -->
<Story name="Label and divider" asChild>
  <Menu.Root kind="action" open>
    <Menu.Trigger>
      {#snippet child({ props })}<Button {...props} chevron>Commit</Button>{/snippet}
    </Menu.Trigger>
    <Menu.Content width={260}>
      <Menu.Label>Commit</Menu.Label>
      <Menu.Item onselect={nothing}>Commit</Menu.Item>
      <Menu.Item onselect={nothing}>Commit and push</Menu.Item>
      <Menu.Divider />
      <Menu.Label>Last commit</Menu.Label>
      <Menu.Item onselect={nothing}>Amend the last commit</Menu.Item>
      <Menu.Item onselect={nothing}>Undo the last commit</Menu.Item>
    </Menu.Content>
  </Menu.Root>
</Story>

<!-- A part that scrolls alone under one that stays: the models scroll, the switch under them stays. -->
<Story name="Scroll" asChild>
  <Menu.Root kind="pick" open>
    <Menu.Trigger>
      {#snippet child({ props })}<Button {...props} variant="ghost" chevron>Opus 5.5</Button>{/snippet}
    </Menu.Trigger>
    <Menu.Content width={300} class="flex max-h-[240px]! flex-col overflow-y-hidden">
      <Menu.Label>Model</Menu.Label>
      <Menu.Scroll>
        <Menu.Picks value="opus">
          <Menu.Pick value="opus" beside detail="Complex reasoning" stay>Opus 5.5</Menu.Pick>
          <Menu.Pick value="sonnet" beside detail="Everyday coding" stay>Sonnet 5.5</Menu.Pick>
          <Menu.Pick value="haiku" beside detail="Quick tasks" stay>Haiku 5.5</Menu.Pick>
          <Menu.Pick value="opus-4" beside detail="The last one" stay>Opus 4.8</Menu.Pick>
          <Menu.Pick value="sonnet-4" beside detail="The last one" stay>Sonnet 4.8</Menu.Pick>
          <Menu.Pick value="haiku-4" beside detail="The last one" stay>Haiku 4.8</Menu.Pick>
        </Menu.Picks>
      </Menu.Scroll>
      <Menu.Divider />
      <Menu.Toggle look="switch" checked detail="Plans big tasks as workflows">Ultracode</Menu.Toggle>
    </Menu.Content>
  </Menu.Root>
</Story>

<!-- More picks than `maxPicks`: the menu is that high and scrolls to the one picked. -->
<Story name="Many picks" asChild>
  <Menu.Root kind="pick" open>
    <Menu.Trigger>
      {#snippet child({ props })}<Button {...props} variant="ghost" chevron>project-14</Button>{/snippet}
    </Menu.Trigger>
    <Menu.Content width={240} maxPicks={6} label="Project">
      <Menu.Picks value="project-14">
        {#each Array.from({ length: 24 }, (_, i) => `project-${i + 1}`) as project (project)}
          <Menu.Pick value={project} icon={Folder}>{project}</Menu.Pick>
        {/each}
      </Menu.Picks>
    </Menu.Content>
  </Menu.Root>
</Story>

<!-- The last row of a menu that picks adds another thing; beside marks of 20 its words stand where
     theirs do (`lead`). -->
<Story name="Add" asChild>
  <Menu.Root kind="pick" open>
    <Menu.Trigger>
      {#snippet child({ props })}<Button {...props} size="sm" chevron pill>
          {#snippet leading()}<AccountAvatar letter="W" color={AVATAR_COLORS[1]} size={20} />{/snippet}
          Work
        </Button>{/snippet}
    </Menu.Trigger>
    <Menu.Content width={280}>
      <Menu.Label>Account</Menu.Label>
      <Menu.Picks value="work">
        <Menu.Pick value="work">
          {#snippet leading()}<AccountAvatar letter="W" color={AVATAR_COLORS[1]} size={20} />{/snippet}
          Work <span class="text-muted">Team</span>
        </Menu.Pick>
        <Menu.Pick value="personal">
          {#snippet leading()}<AccountAvatar letter="P" color={AVATAR_COLORS[0]} size={20} />{/snippet}
          Personal <span class="text-muted">Max</span>
        </Menu.Pick>
      </Menu.Picks>
      <Menu.Add lead={20} onselect={nothing}>Link an AI account</Menu.Add>
    </Menu.Content>
  </Menu.Root>
</Story>

<!-- Nothing to pick: the words say so, and the keys reach them. -->
<Story name="Empty" asChild>
  <Menu.Root kind="pick" open>
    <Menu.Trigger>
      {#snippet child({ props })}<Button {...props} variant="ghost" chevron>Branch</Button>{/snippet}
    </Menu.Trigger>
    <Menu.Content width={240}>
      <Menu.Label>Remote branches</Menu.Label>
      <Menu.Empty />
      <Menu.Divider />
      <Menu.Label>Tags</Menu.Label>
      <Menu.Empty text="No tags yet" />
    </Menu.Content>
  </Menu.Root>
</Story>

<!-- The rest of the rows is on its way: a spinner after a moment, words where the menu does not tell. -->
<Story name="Loading" asChild>
  <Menu.Root kind="pick" open>
    <Menu.Trigger>
      {#snippet child({ props })}<Button {...props} variant="ghost" chevron>main</Button>{/snippet}
    </Menu.Trigger>
    <Menu.Content width={240}>
      <Menu.Picks value="main">
        <Menu.Pick value="main">main</Menu.Pick>
      </Menu.Picks>
      <Menu.Loading />
      <Menu.Divider />
      <Menu.Loading text="Reading the remote branches" />
    </Menu.Content>
  </Menu.Root>
</Story>

<!-- The rows could not be read: the reason, and a row that reads them again. -->
<Story name="Failed" asChild>
  <Menu.Root kind="pick" open>
    <Menu.Trigger>
      {#snippet child({ props })}<Button {...props} variant="ghost" chevron>main</Button>{/snippet}
    </Menu.Trigger>
    <Menu.Content width={260}>
      <Menu.Picks value="main">
        <Menu.Pick value="main">main</Menu.Pick>
      </Menu.Picks>
      <Menu.Divider />
      <Menu.Failed text="The remote branches could not be read" onretry={nothing} />
    </Menu.Content>
  </Menu.Root>
</Story>

<!-- The keys opened it: the row they are at is lit; under the pointer a row is lit too, pressed it is
     shaded at once. -->
<Story name="Lit, pressed and the keys" asChild>
  <Force rows={{ Copy: ['lit', 'focus-visible'], Find: ['lit', 'hover', 'active'] }} keys>
    <Menu.Root kind="action" open>
      <Menu.Trigger>
        {#snippet child({ props })}<IconButton {...props} label="More" icon={Ellipsis} />{/snippet}
      </Menu.Trigger>
      <Menu.Content width={250}>
        <Menu.Item keys="Ctrl F" onselect={nothing}>Find in page</Menu.Item>
        <Menu.Item onselect={nothing}>Copy address</Menu.Item>
        <Menu.Item onselect={nothing}>Reload</Menu.Item>
      </Menu.Content>
    </Menu.Root>
  </Force>
</Story>

<!-- Words without a place to break: names are cut with their tooltip; the label, a reason and a row
     that adds wrap. -->
<Story name="Long words" asChild>
  <Menu.Root kind="pick" open>
    <Menu.Trigger>
      {#snippet child({ props })}<Button {...props} variant="outline" chevron>Long names</Button>{/snippet}
    </Menu.Trigger>
    <Menu.Content width={230}>
      <Menu.Label>{LONG}</Menu.Label>
      <Menu.Picks value="long">
        <Menu.Pick value="long" icon={Folder} detail={LONG} mark="needsYou">{LONG}</Menu.Pick>
        <Menu.Pick value="off" icon={Folder} why="Not in {LONG}">{LONG}</Menu.Pick>
      </Menu.Picks>
      <Menu.Failed text={LONG} onretry={nothing} />
      <Menu.Add onselect={nothing}>{LONG}</Menu.Add>
    </Menu.Content>
  </Menu.Root>
</Story>

<!-- At the window's edge it moves in to stay 8 px clear of it, whatever its corner says. -->
<Story name="At the window's edge" asChild>
  <div class="flex justify-end">
    <Menu.Root kind="action" open>
      <Menu.Trigger>
        {#snippet child({ props })}<IconButton {...props} label="More" icon={Ellipsis} />{/snippet}
      </Menu.Trigger>
      <Menu.Content width={300} align="start">
        <Menu.Item onselect={nothing}>Open in a new tab</Menu.Item>
        <Menu.Item onselect={nothing}>Copy the path of this file</Menu.Item>
      </Menu.Content>
    </Menu.Root>
  </div>
</Story>

<!-- What opens a menu: closed, under the pointer, with the keys' focus, open, and off. -->
<Story name="Trigger" asChild>
  <Rows>
    {#each ['Rest', 'Hover', 'Focus', 'Off'] as state (state)}
      <Row name={state.toLowerCase()}>
        <Menu.Root kind="action">
          <Menu.Trigger disabled={state === 'Off'}>
            {#snippet child({ props })}
              <Button
                {...props}
                variant="ghost"
                chevron
                data-force={state === 'Hover' ? 'hover' : state === 'Focus' ? 'focus-visible' : undefined}
              >
                Actions
              </Button>
            {/snippet}
          </Menu.Trigger>
          <Menu.Content>
            <Menu.Item onselect={nothing}>Rename</Menu.Item>
          </Menu.Content>
        </Menu.Root>
      </Row>
    {/each}
    <Row name="open">
      <Menu.Root kind="action" open>
        <Menu.Trigger>
          {#snippet child({ props })}<Button {...props} variant="ghost" chevron>Actions</Button>{/snippet}
        </Menu.Trigger>
        <Menu.Content>
          <Menu.Item onselect={nothing}>Rename</Menu.Item>
          <Menu.Item onselect={nothing}>Duplicate</Menu.Item>
        </Menu.Content>
      </Menu.Root>
    </Row>
  </Rows>
</Story>
