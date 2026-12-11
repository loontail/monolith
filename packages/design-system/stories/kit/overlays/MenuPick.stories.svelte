<script module lang="ts">
  // Menu.Picks and Menu.Pick: rows of which one is the current one, its check at the end. A pick
  // with a second line under its name or beside it, a mark of its state, an avatar; one that leaves
  // the menu open (`stay`); one off with its reason, dimmed, at work; one whose icon only is amber.
  // The parent may decide (`onchange`): a pick that asks first does not move the check.
  import { defineMeta } from '@storybook/svelte-vite';
  import AccountAvatar from '../../../src/AccountAvatar.svelte';
  import { AVATAR_COLORS } from '../../../src/base/identity';
  import Button from '../../../src/Button.svelte';
  import { Folder, ShieldOff } from '../../../src/icons';
  import * as Menu from '../../../src/menu/menu';
  import MenuPick from '../../../src/menu/MenuPick.svelte';
  import type { MenuPickProps } from '../../../src/types';
  import Force from './parts/Force.svelte';

  const LONG = 'C:/work/atlas/crates/runtime/src/session/lifecycle/resize_callers_of_the_terminal.rs';
  const MARKS = ['working', 'needsYou', 'result', 'done', 'failed', 'stopped', 'available', 'off'] as const;

  type Args = Omit<MenuPickProps, 'children'> & { label: string };

  const { Story } = defineMeta({
    title: 'Kit/Overlays/MenuPick',
    component: MenuPick,
    render: template,
    args: { label: 'billing-api', value: 'billing-api', icon: Folder },
    argTypes: {
      label: { control: 'text', description: 'The words (the `children` snippet).' },
      detail: { control: 'text' },
      tone: { control: 'select', options: ['muted', 'fg', 'attention', 'ok', 'error', 'info', 'faint'] },
      mark: { control: 'select', options: [undefined, ...MARKS] },
      why: { control: 'text' },
      tip: { control: 'text' },
      icon: { control: false },
      file: { control: false },
      leading: { control: false },
      onselect: { control: false },
    },
  });
</script>

<!-- The row among two others; `atlas` is picked. -->
{#snippet template({ label, ...args }: Args)}
  <Menu.Root kind="pick" open>
    <Menu.Trigger>
      {#snippet child({ props })}<Button {...props} variant="ghost" chevron icon={Folder}>
          atlas
        </Button>{/snippet}
    </Menu.Trigger>
    <Menu.Content width={300} label="Project">
      <Menu.Picks value="atlas">
        <Menu.Pick value="atlas" icon={Folder}>atlas</Menu.Pick>
        <MenuPick {...args}>{label}</MenuPick>
        <Menu.Pick value="infra" icon={Folder}>infra</Menu.Pick>
      </Menu.Picks>
    </Menu.Content>
  </Menu.Root>
{/snippet}

<Story name="Playground" />

<Story name="Picked" args={{ value: 'atlas', label: 'atlas, again' }} />

<Story name="With a second line" args={{ detail: 'Limit until 21:00', tone: 'attention' }} />

<Story name="Off with a reason" args={{ why: 'One moment: the last change is being applied' }} />

<!-- Accounts: an avatar, a second line in its tone; the one picked has the check. -->
<Story name="Accounts" asChild>
  <Menu.Root kind="pick" open>
    <Menu.Trigger>
      {#snippet child({ props })}<Button {...props} size="sm" chevron pill>
          {#snippet leading()}<AccountAvatar letter="W" color={AVATAR_COLORS[1]} size={20} />{/snippet}
          Work
        </Button>{/snippet}
    </Menu.Trigger>
    <Menu.Content width={344} align="start">
      <Menu.Label>Account</Menu.Label>
      <Menu.Picks value="work">
        <Menu.Pick value="work" detail="Limit until 21:00" tone="attention">
          {#snippet leading()}<AccountAvatar letter="W" color={AVATAR_COLORS[1]} size={24} />{/snippet}
          Work <span class="text-muted">Team</span>
        </Menu.Pick>
        <Menu.Pick value="personal" detail="9% left" tone="attention">
          {#snippet leading()}<AccountAvatar letter="P" color={AVATAR_COLORS[0]} size={24} />{/snippet}
          Personal <span class="text-muted">Max</span>
        </Menu.Pick>
        <Menu.Pick value="client">
          {#snippet leading()}<AccountAvatar letter="C" color={AVATAR_COLORS[2]} size={24} />{/snippet}
          Client <span class="text-muted">Pro</span>
        </Menu.Pick>
        <Menu.Pick value="lab" detail="Signed out" tone="error">
          {#snippet leading()}<AccountAvatar letter="L" color={AVATAR_COLORS[3]} size={24} />{/snippet}
          Lab <span class="text-muted">Max</span>
        </Menu.Pick>
      </Menu.Picks>
    </Menu.Content>
  </Menu.Root>
</Story>

<!-- A second line beside the name, on the row's one line (it is cut first); picks that leave the menu
     open, one off while a pick goes, one whose icon alone is amber. -->
<Story name="Beside, stay and amber" asChild>
  <Menu.Root kind="pick" open>
    <Menu.Trigger>
      {#snippet child({ props })}<Button {...props} variant="ghost" size="sm" chevron>
          Opus 5.5
        </Button>{/snippet}
    </Menu.Trigger>
    <Menu.Content width={390}>
      <Menu.Label>Model</Menu.Label>
      <Menu.Picks value="opus">
        <Menu.Pick value="opus" beside detail="Complex reasoning and long tasks" stay>
          Opus 5.5<span class="ml-2 text-faint">Default</span>
        </Menu.Pick>
        <Menu.Pick value="haiku" beside detail="Quick, simple tasks · up to High" stay>Haiku 5.5</Menu.Pick>
        <Menu.Pick
          value="sonnet"
          beside
          detail="Everyday coding"
          why="One moment: the last change is being applied"
        >
          Sonnet 5.5
        </Menu.Pick>
        <Menu.Pick value="fable" beside detail="Uses credits" tone="attention">Fable 5.2</Menu.Pick>
      </Menu.Picks>
      <Menu.Divider />
      <Menu.Label>Permissions</Menu.Label>
      <Menu.Picks value="ask">
        <Menu.Pick value="ask">Ask each time</Menu.Pick>
        <Menu.Pick value="bypass" icon={ShieldOff} iconAttention detail="Never asks">Bypass</Menu.Pick>
      </Menu.Picks>
    </Menu.Content>
  </Menu.Root>
</Story>

<!-- Each mark of a state at the row's end; lit, pressed, off, dimmed, busy. -->
<Story name="Marks and states" asChild>
  <Force rows={{ 'Lit by the pointer': ['lit', 'hover'], Pressed: ['lit', 'hover', 'active'] }}>
    <Menu.Root kind="pick" open>
      <Menu.Trigger>
        {#snippet child({ props })}<Button {...props} variant="ghost" chevron>Chats</Button>{/snippet}
      </Menu.Trigger>
      <Menu.Content width={300}>
        <Menu.Picks value="done">
          {#each MARKS as mark (mark)}
            <Menu.Pick value={mark} {mark}>{mark}</Menu.Pick>
          {/each}
        </Menu.Picks>
        <Menu.Divider />
        <Menu.Picks value={null}>
          <Menu.Pick value="lit">Lit by the pointer</Menu.Pick>
          <Menu.Pick value="pressed">Pressed</Menu.Pick>
          <Menu.Pick value="disabled" disabled>Off</Menu.Pick>
          <Menu.Pick value="dim" dim>Dimmed, still acts</Menu.Pick>
          <Menu.Pick value="busy" icon={Folder} busy>Busy</Menu.Pick>
        </Menu.Picks>
      </Menu.Content>
    </Menu.Root>
  </Force>
</Story>

<Story name="Long words" asChild>
  <Menu.Root kind="pick" open>
    <Menu.Trigger>
      {#snippet child({ props })}<Button {...props} variant="outline" chevron>Long names</Button>{/snippet}
    </Menu.Trigger>
    <Menu.Content width={240}>
      <Menu.Picks value="a" label="Folders">
        <Menu.Pick value="a" icon={Folder} detail={LONG} mark="needsYou">{LONG}</Menu.Pick>
        <Menu.Pick value="b" icon={Folder} beside detail={LONG}>atlas</Menu.Pick>
        <Menu.Pick value="c" icon={Folder} why="Not in {LONG}">{LONG}</Menu.Pick>
      </Menu.Picks>
    </Menu.Content>
  </Menu.Root>
</Story>
