<script module lang="ts">
  // Menu.Item: a row of a menu of actions. What it holds: an icon, a file's icon, a mark (an avatar),
  // a second line in a tone, the keys that do the same, the chevron of a next step, the dot of
  // unsaved edits. Its states: lit by the pointer or the keys, pressed, red (`danger`), off, off with
  // its reason, dimmed (it still acts), at work (`busy`), and what it stands for at work elsewhere
  // (`working`). Words that do not fit.
  import { defineMeta } from '@storybook/svelte-vite';
  import AccountAvatar from '../../../src/AccountAvatar.svelte';
  import { AVATAR_COLORS } from '../../../src/base/identity';
  import IconButton from '../../../src/IconButton.svelte';
  import { Copy, Ellipsis, EyeOff, File, Git, Globe, Settings, Trash2 } from '../../../src/icons';
  import * as Menu from '../../../src/menu/menu';
  import MenuItem from '../../../src/menu/MenuItem.svelte';
  import type { MenuItemProps } from '../../../src/types';
  import Force from './parts/Force.svelte';

  const LONG = 'C:/work/atlas/crates/runtime/src/session/lifecycle/resize_callers_of_the_terminal.rs';
  const TONES = ['muted', 'fg', 'attention', 'ok', 'error', 'info', 'faint'] as const;
  const nothing = () => undefined;

  type Args = Omit<MenuItemProps, 'children'> & { label: string };

  const { Story } = defineMeta({
    title: 'Kit/Overlays/MenuItem',
    component: MenuItem,
    render: template,
    args: { label: 'Copy path', icon: Copy, onselect: nothing },
    argTypes: {
      label: { control: 'text', description: 'The words (the `children` snippet).' },
      detail: { control: 'text' },
      tone: { control: 'select', options: TONES },
      keys: { control: 'text' },
      why: { control: 'text' },
      tip: { control: 'text' },
      icon: { control: false },
      file: { control: false },
      leading: { control: false },
      onselect: { control: false },
    },
    parameters: { covers: ['src/menu/MenuRow.svelte', 'src/menu/MenuRowFrame.svelte'] },
  });
</script>

<!-- The row between two others, in an open menu. -->
{#snippet template({ label, ...args }: Args)}
  <Menu.Root kind="action" open>
    <Menu.Trigger>
      {#snippet child({ props })}<IconButton {...props} label="More" icon={Ellipsis} />{/snippet}
    </Menu.Trigger>
    <Menu.Content width={300}>
      <Menu.Item icon={File} onselect={nothing}>Open</Menu.Item>
      <MenuItem {...args}>{label}</MenuItem>
      <Menu.Item icon={Settings} onselect={nothing}>Settings</Menu.Item>
    </Menu.Content>
  </Menu.Root>
{/snippet}

<Story name="Playground" />

<Story
  name="With a second line"
  args={{ label: 'infra', icon: Git, detail: 'Sign in to GitLab', tone: 'error' }}
/>

<Story name="Keys" args={{ label: 'Find in page', icon: undefined, keys: 'Ctrl F' }} />

<Story name="Off with a reason" args={{ label: 'Open in system browser', why: 'Not for a file' }} />

<Story name="Danger" args={{ label: 'Delete…', icon: Trash2, danger: true }} />

<!-- What a row holds: an icon, a file's own icon, a mark, keys, a next step, unsaved edits. -->
<Story name="What it holds" asChild>
  <Menu.Root kind="action" open>
    <Menu.Trigger>
      {#snippet child({ props })}<IconButton {...props} label="More" icon={Ellipsis} />{/snippet}
    </Menu.Trigger>
    <Menu.Content width={320}>
      <Menu.Item onselect={nothing}>Words alone</Menu.Item>
      <Menu.Item icon={Globe} onselect={nothing}>An icon</Menu.Item>
      <Menu.Item icon={Git} iconSize={18} onselect={nothing}>An icon of 18</Menu.Item>
      <Menu.Item file={{ name: 'session.rs' }} onselect={nothing}>A file's own icon</Menu.Item>
      <Menu.Item file={{ name: 'crates', folder: true }} onselect={nothing}>A folder's</Menu.Item>
      <Menu.Item onselect={nothing}>
        {#snippet leading()}<AccountAvatar letter="W" color={AVATAR_COLORS[1]} size={24} />{/snippet}
        A mark
      </Menu.Item>
      <Menu.Item keys="Ctrl Shift P" onselect={nothing}>Keys</Menu.Item>
      <Menu.Item icon={File} more onselect={nothing}>A next step</Menu.Item>
      <Menu.Item file={{ name: 'lib.rs' }} unsaved onselect={nothing}>Unsaved edits</Menu.Item>
    </Menu.Content>
  </Menu.Root>
</Story>

<!-- The second line in each tone, and one whose parts have tones of their own. -->
<Story name="Second lines" asChild>
  <Menu.Root kind="action" open>
    <Menu.Trigger>
      {#snippet child({ props })}<IconButton {...props} label="More" icon={Ellipsis} />{/snippet}
    </Menu.Trigger>
    <Menu.Content width={320}>
      {#each TONES as tone (tone)}
        <Menu.Item icon={Git} detail="A second line, {tone}" {tone} onselect={nothing}>infra</Menu.Item>
      {/each}
      <Menu.Item icon={Git} onselect={nothing}>
        infra
        {#snippet detail()}<span class="text-ok">2 ahead</span> ·
          <span class="text-error">1 behind</span>{/snippet}
      </Menu.Item>
    </Menu.Content>
  </Menu.Root>
</Story>

<!-- At rest; lit by the pointer, and pressed; lit by the keys; red, lit; off; off with its reason;
     dimmed; at work; and what it stands for at work elsewhere (still usable). -->
<Story name="States" asChild>
  <Force
    rows={{
      Hover: ['lit', 'hover'],
      Pressed: ['lit', 'hover', 'active'],
      Keys: ['lit', 'focus-visible'],
      'Delete, lit': ['lit', 'hover'],
    }}
  >
    <Menu.Root kind="action" open>
      <Menu.Trigger>
        {#snippet child({ props })}<IconButton {...props} label="More" icon={Ellipsis} />{/snippet}
      </Menu.Trigger>
      <Menu.Content width={300}>
        <Menu.Item icon={Copy} onselect={nothing}>Rest</Menu.Item>
        <Menu.Item icon={Copy} onselect={nothing}>Hover</Menu.Item>
        <Menu.Item icon={Copy} onselect={nothing}>Pressed</Menu.Item>
        <Menu.Item icon={Copy} onselect={nothing}>Keys</Menu.Item>
        <Menu.Item icon={Trash2} danger onselect={nothing}>Delete</Menu.Item>
        <Menu.Item icon={Trash2} danger onselect={nothing}>Delete, lit</Menu.Item>
        <Menu.Item icon={EyeOff} disabled onselect={nothing}>Off</Menu.Item>
        <Menu.Item icon={EyeOff} why="Not for a file" onselect={nothing}>Off with a reason</Menu.Item>
        <Menu.Item icon={Globe} dim onselect={nothing}>Dimmed, still acts</Menu.Item>
        <Menu.Item icon={Globe} busy onselect={nothing}>Busy</Menu.Item>
        <Menu.Item icon={Git} detail="Signing in" working onselect={nothing}>Working elsewhere</Menu.Item>
        <Menu.Item icon={Copy} tip="Copies C:/work/atlas" onselect={nothing}>With a tooltip</Menu.Item>
      </Menu.Content>
    </Menu.Root>
  </Force>
</Story>

<!-- Words that do not fit are cut, with their tooltip; the keys and the chevron keep their place. -->
<Story name="Long words" asChild>
  <Menu.Root kind="action" open>
    <Menu.Trigger>
      {#snippet child({ props })}<IconButton {...props} label="More" icon={Ellipsis} />{/snippet}
    </Menu.Trigger>
    <Menu.Content width={240}>
      <Menu.Item file={{ name: 'lifecycle.rs' }} onselect={nothing}>{LONG}</Menu.Item>
      <Menu.Item icon={Git} detail={LONG} tone="error" onselect={nothing}>{LONG}</Menu.Item>
      <Menu.Item keys="Ctrl Shift F" onselect={nothing}>{LONG}</Menu.Item>
      <Menu.Item icon={File} more onselect={nothing}>{LONG}</Menu.Item>
    </Menu.Content>
  </Menu.Root>
</Story>
