<script module lang="ts">
  // Menu.Card: the head of a menu that is about one thing (a chat's account): its picture and lines
  // on a ground of their own, above the rows. Choosing it goes where that thing is set up (its icon
  // in the corner, `label` its name); without `onselect` it only shows, and the keys pass it by. Lit
  // by the pointer or the keys; words that do not fit.
  import { defineMeta } from '@storybook/svelte-vite';
  import AccountAvatar from '../../../src/AccountAvatar.svelte';
  import { AVATAR_COLORS } from '../../../src/base/identity';
  import Button from '../../../src/Button.svelte';
  import { Settings } from '../../../src/icons';
  import * as Menu from '../../../src/menu/menu';
  import MenuCard from '../../../src/menu/MenuCard.svelte';
  import ProgressBar from '../../../src/ProgressBar.svelte';
  import Force from './parts/Force.svelte';

  const LONG = 'C:/work/atlas/crates/runtime/src/session/lifecycle/resize_callers_of_the_terminal.rs';
  const nothing = () => undefined;

  const { Story } = defineMeta({
    title: 'Kit/Overlays/MenuCard',
    component: MenuCard,
    parameters: { layout: 'fullscreen' },
  });
</script>

{#snippet account(name: string, line: string)}
  <AccountAvatar letter={name[0] ?? 'W'} color={AVATAR_COLORS[1]} size={34} />
  <span class="grid min-w-0 flex-1">
    <span class="truncate font-semibold">{name}</span>
    <span class="truncate text-label text-muted">{line}</span>
  </span>
{/snippet}

{#snippet limits()}
  <span
    class="grid grid-cols-[76px_minmax(0,1fr)_36px_72px] items-center gap-x-2.5 gap-y-2 text-caption tabular-nums"
  >
    <span class="text-muted">5 hours</span>
    <ProgressBar value={100} tone="attention" width="full" on="selected" label="5 hours" />
    <span class="text-right font-semibold">100%</span>
    <span class="text-attention">until 21:00</span>
    <span class="text-muted">Week</span>
    <ProgressBar value={34} tone="muted" width="full" on="selected" label="Week" />
    <span class="text-right font-semibold">34%</span>
    <span class="text-faint">resets Sat</span>
  </span>
  <span class="text-caption text-faint">Used of each limit · updated 4 min ago</span>
{/snippet}

{#snippet trigger()}
  <Menu.Trigger>
    {#snippet child({ props })}
      <Button {...props} size="sm" chevron pill>
        {#snippet leading()}<AccountAvatar letter="W" color={AVATAR_COLORS[1]} size={20} />{/snippet}
        Work <span class="font-normal text-muted">Team</span>
      </Button>
    {/snippet}
  </Menu.Trigger>
{/snippet}

<!-- A chat's account: the card leads to its settings; the other accounts under it. -->
<Story name="Leads somewhere" asChild>
  <Menu.Root kind="action" open>
    {@render trigger()}
    <Menu.Content width={340} label="Account">
      <Menu.Card label="Account settings" icon={Settings} onselect={nothing}>
        {#snippet head()}{@render account('Work', 'Team · sam@atlas.example.com')}{/snippet}
        {@render limits()}
      </Menu.Card>
      <Menu.Picks label="Other accounts">
        <Menu.Pick value="personal" tone="muted" onselect={nothing}>
          {#snippet leading()}<AccountAvatar letter="P" color={AVATAR_COLORS[0]} size={22} />{/snippet}
          Personal <span class="text-muted">Max</span>
        </Menu.Pick>
      </Menu.Picks>
      <Menu.Add lead={20} onselect={nothing}>Link an AI account</Menu.Add>
    </Menu.Content>
  </Menu.Root>
</Story>

<!-- It only shows: no sign in the corner, the keys pass it by. -->
<Story name="Only shows" asChild>
  <Menu.Root kind="action" open>
    {@render trigger()}
    <Menu.Content width={340} label="Account">
      <Menu.Card>
        {#snippet head()}{@render account('Work', 'Team · sam@atlas.example.com')}{/snippet}
      </Menu.Card>
      <Menu.Item onselect={nothing}>Sign out</Menu.Item>
    </Menu.Content>
  </Menu.Root>
</Story>

<!-- Lit by the pointer, as one row. -->
<Story name="Lit" asChild>
  <Force rows={{ Work: ['lit', 'hover'] }}>
    <Menu.Root kind="action" open>
      {@render trigger()}
      <Menu.Content width={340} label="Account">
        <Menu.Card label="Account settings" icon={Settings} onselect={nothing}>
          {#snippet head()}{@render account('Work', 'Team · sam@atlas.example.com')}{/snippet}
          {@render limits()}
        </Menu.Card>
        <Menu.Item onselect={nothing}>Sign out</Menu.Item>
      </Menu.Content>
    </Menu.Root>
  </Force>
</Story>

<Story name="Long words" asChild>
  <Menu.Root kind="action" open>
    {@render trigger()}
    <Menu.Content width={280} label="Account">
      <Menu.Card label="Account settings" icon={Settings} onselect={nothing}>
        {#snippet head()}{@render account(LONG, LONG)}{/snippet}
      </Menu.Card>
      <Menu.Item onselect={nothing}>Sign out</Menu.Item>
    </Menu.Content>
  </Menu.Root>
</Story>
