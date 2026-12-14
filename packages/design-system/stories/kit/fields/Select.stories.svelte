<script module lang="ts">
  // Select: one of a list that opens, a button with the choice on it and a menu that only picks.
  // Its widths (its own, a given one, a form row's), with icons, details, groups, a mark of its own
  // (an account's avatar), the last row that adds; off, off with a reason, busy, a choice that is
  // gone (`tone`), nothing chosen yet, nothing to choose; open; and words that do not fit.
  import { defineMeta } from '@storybook/svelte-vite';
  import AccountAvatar from '../../../src/AccountAvatar.svelte';
  import { AVATAR_COLORS } from '../../../src/base/identity';
  import { Laptop, Moon, Sun, Terminal } from '../../../src/icons';
  import Select from '../../../src/Select.svelte';
  import type { Choice } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const HOSTS: Choice[] = [
    { value: 'github', label: 'GitHub' },
    { value: 'gitlab', label: 'GitLab' },
    { value: 'gitea', label: 'Gitea', disabled: true, why: 'Not supported yet' },
  ];
  const THEMES: Choice[] = [
    { value: 'dark', label: 'Dusk', icon: Moon },
    { value: 'light', label: 'Fog', icon: Sun },
    { value: 'system', label: 'System', icon: Laptop },
  ];
  const SHELLS: Choice[] = [
    {
      value: 'pwsh',
      label: 'PowerShell 7',
      icon: Terminal,
      detail: 'C:\\Program Files\\PowerShell\\7\\pwsh.exe',
    },
    { value: 'cmd', label: 'Command Prompt', icon: Terminal, detail: 'C:\\Windows\\System32\\cmd.exe' },
    { value: 'bash', label: 'Git Bash', icon: Terminal, detail: 'C:\\Program Files\\Git\\bin\\bash.exe' },
  ];
  const ACCOUNTS: Choice[] = [
    { value: 'work', label: 'Work', detail: 'sam@example.com' },
    { value: 'personal', label: 'Personal', detail: 'sam.personal@example.com' },
  ];
  const MANY: Choice[] = Array.from({ length: 14 }, (_, i) => ({
    value: `v${i + 1}`,
    label: `Version 1.${i}.0`,
  }));
  const LONG: Choice[] = [
    { value: 'long', label: 'A model whose name is much longer than the button that shows it' },
    { value: 'short', label: 'Short' },
  ];

  const { Story } = defineMeta({
    title: 'Kit/Fields/Select',
    component: Select,
    args: { label: 'Host', items: HOSTS, value: 'github', placeholder: 'Choose a host' },
    argTypes: {
      items: { control: 'object' },
      groups: { control: 'object' },
      width: { control: 'select', options: [undefined, 160, 240, 'full'] },
      menuWidth: { control: 'number' },
      tone: { control: 'select', options: [undefined, 'attention'] },
      why: { control: 'text' },
      busy: { control: 'boolean' },
      disabled: { control: 'boolean' },
      open: { control: 'boolean' },
      mark: { control: false },
      add: { control: false },
      ref: { control: false },
    },
  });
</script>

{#snippet avatar(value: string, size: 18 | 24)}
  <AccountAvatar
    letter={value === 'work' ? 'W' : 'P'}
    color={AVATAR_COLORS[value === 'work' ? 1 : 2] ?? '#677181'}
    {size}
  />
{/snippet}

<!-- The props as the controls set them. -->
<Story name="Playground" />

<!-- Open: the menu picks, its choice ticked; one that cannot be picked says why. -->
<Story name="Open" args={{ open: true }} />

<Story
  name="Open with icons and details"
  args={{ label: 'Shell', items: SHELLS, value: 'pwsh', open: true }}
/>

<Story
  name="Open with groups"
  args={{
    label: 'Theme',
    items: undefined,
    groups: [
      { label: 'Themes', items: THEMES },
      { label: 'Hosts', items: HOSTS.slice(0, 2) },
    ],
    value: 'light',
    open: true,
  }}
/>

<Story name="Open, scrolled" args={{ label: 'Version', items: MANY, value: 'v3', open: true }} />

<Story
  name="Open, nothing to choose"
  args={{ label: 'Branch', items: [], value: null, empty: 'No branches', open: true }}
/>

<!-- An account's own mark on the button and in its rows, and the last row that adds. -->
<Story name="Mark and add" asChild>
  <Select
    label="Account"
    items={ACCOUNTS}
    value="work"
    mark={avatar}
    open
    add={{ label: 'Link an AI account', onselect: () => undefined }}
  />
</Story>

<!-- The button in each state: at rest, under the pointer, pressed, the keys' focus, off, off with
     its reason, busy, nothing chosen yet, a choice that is gone. -->
<Story name="States" asChild>
  <Rows>
    <Row name="states">
      <Select label="Rest" items={HOSTS} value="github" />
      <Select label="Hover" items={HOSTS} value="github" data-force="hover" />
      <Select label="Pressed" items={HOSTS} value="github" data-force="hover active" />
      <Select label="Focus" items={HOSTS} value="github" data-force="focus-visible" />
    </Row>
    <Row name="off">
      <Select label="Off" items={HOSTS} value="github" disabled />
      <Select label="Why" items={HOSTS} value="github" why="Set by your organization" />
      <Select label="Busy" items={HOSTS} value="github" busy />
    </Row>
    <Row name="choice">
      <Select label="Nothing chosen" items={HOSTS} value={null} placeholder="Choose a host" />
      <Select
        label="Gone"
        items={[{ value: 'gone', label: 'Not found' }, ...HOSTS]}
        value="gone"
        tone="attention"
      />
      <Select label="With icon" items={THEMES} value="system" />
      <Select label="With mark" items={ACCOUNTS} value="personal" mark={avatar} />
    </Row>
  </Rows>
</Story>

<!-- Its width: its own, a given one (its words cut), a form row's (as high as a field). -->
<Story name="Widths and long words" asChild>
  <Rows>
    <Row name="own">
      <Select label="Own" items={LONG} value="short" />
      <Select label="Own, long" items={LONG} value="long" />
    </Row>
    <Row name="given 160">
      <Select label="Given" items={LONG} value="long" width={160} />
      <Select label="Given, short" items={LONG} value="short" width={160} />
    </Row>
    <Row name="full">
      <span class="grid w-[280px]">
        <Select label="Full" items={SHELLS} value="pwsh" width="full" />
      </span>
    </Row>
    <Row name="narrow">
      <span class="flex w-[110px]"><Select label="Narrow" items={LONG} value="long" /></span>
    </Row>
  </Rows>
</Story>
