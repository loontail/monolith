<script lang="ts">
  // DEV ONLY: controls that choose, in every state.
  import {
    AccountAvatar,
    Checkbox,
    ChoiceTiles,
    Chips,
    ProfileRing,
    Radio,
    RadioGroup,
    Segmented,
    Select,
    Slider,
    Switch,
    type Choice,
  } from '$lib/components/ui';
  import { Bot, Eye, Terminal } from '$lib/components/ui/icons';
  import { ACCOUNTS, RINGS } from './colors';
  import Row from './Row.svelte';

  type Scope = 'all' | 'problems' | 'mine';
  const SCOPES: readonly Choice<Scope>[] = [
    { value: 'all', label: 'All' },
    { value: 'problems', label: 'Problems' },
    { value: 'mine', label: 'Mine', why: 'Sign in to see yours' },
  ];
  const LIMITS = [
    'Never',
    '7 days',
    '14 days',
    '30 days',
    '60 days',
    '90 days',
    '180 days',
    'A year',
    'Two years',
  ];

  let on = $state(true);
  let saved = $state(false);
  let tries = $state(0);
  let box = $state(false);
  let part = $state<boolean | 'mixed'>('mixed');
  let auth = $state<'token' | 'session' | 'basic' | null>(null);
  let scope = $state<Scope>('all');
  let view = $state<Scope>('all');
  let size = $state<'small' | 'normal' | 'large'>('normal');
  let wanted = $state<'one' | 'two'>('one');
  let tile = $state<'chat' | 'terminal' | 'bot'>('chat');
  let days = $state('30 days');
  let account = $state<'p' | 'w' | 'x'>('p');
  let profile = $state<string | null>(null);
  let zoom = $state(40);
</script>

<Row name="switch">
  <Switch label="Checklist" bind:checked={on} data-measure="switch" data-walk="switch" />
  <Switch label="Off" checked={false} onchange={() => undefined} data-measure="switch" />
  <Switch label="Focus" checked data-force="focus-visible" />
  <Switch label="Disabled" checked disabled />
  <Switch label="Disabled, off" checked={false} disabled />
  <Switch label="Reason" checked why="Set by your organization" />
  <Switch label="Saving" checked busy />
  <Switch label="Saving, off" checked={false} busy />
  <!-- A parent that does not take the change: it must not move. -->
  <Switch label="Refused" checked={saved} onchange={() => tries++} data-walk="switch-refused" />
  <output class="text-caption text-muted" data-out="tries">{tries}</output>
</Row>

<Row name="checkbox">
  <Checkbox bind:checked={box} data-measure="checkbox-md" data-walk="checkbox">
    Delete the branch too
  </Checkbox>
  <Checkbox bind:checked={part}>Some of them</Checkbox>
  <Checkbox checked disabled>Off</Checkbox>
  <Checkbox checked={false} why="It has unpushed commits">Reason</Checkbox>
  <Checkbox checked data-force="focus-visible">Focus</Checkbox>
  <Checkbox checked label="Without words" />
</Row>
<Row name="checkbox sm">
  <Checkbox size="sm" bind:checked={box} data-measure="checkbox-sm">Amend</Checkbox>
  <Checkbox size="sm" bind:checked={part}>Some</Checkbox>
  <Checkbox size="sm" checked={false}>Remember</Checkbox>
  <Checkbox size="sm" checked disabled>Off</Checkbox>
</Row>

<Row name="radio group">
  <RadioGroup
    label="How to sign in"
    bind:value={auth}
    items={[
      { value: 'token', label: 'A token', detail: 'Pasted once, kept by the host' },
      { value: 'session', label: 'The session of the browser' },
      { value: 'basic', label: 'User and password', why: 'The host refuses it' },
    ]}
    data-walk="radio"
  />
  <RadioGroup label="Own words" value="b" onchange={() => undefined} class="min-w-[160px]">
    <Radio value="a" data-measure="radio">One</Radio>
    <Radio value="b" data-measure="radio">Two</Radio>
    <Radio value="c" disabled>Three</Radio>
  </RadioGroup>
</Row>

<Row name="tiles">
  <ChoiceTiles
    label="What to open"
    columns={3}
    class="w-full"
    bind:value={tile}
    items={[
      { value: 'chat', label: 'Chat', icon: Eye, detail: 'Beside this one' },
      { value: 'terminal', label: 'Terminal', icon: Terminal, detail: 'In the folder' },
      { value: 'bot', label: 'Agent', icon: Bot, detail: 'Not yet', why: 'This account has no agents' },
    ]}
    data-walk="tiles"
  />
</Row>

<Row name="segmented">
  <Segmented
    label="Size"
    bind:value={size}
    items={[
      { value: 'small', label: 'Small' },
      { value: 'normal', label: 'Normal' },
      { value: 'large', label: 'Large' },
    ]}
    data-measure="segmented"
    data-walk="segmented"
  />
  <Segmented
    label="Off"
    disabled
    value="one"
    items={[
      { value: 'one', label: 'One' },
      { value: 'two', label: 'Two' },
    ]}
  />
  <Segmented
    label="Reason"
    bind:value={wanted}
    items={[
      { value: 'one', label: 'One' },
      { value: 'two', label: 'Two', why: 'Only with a remote' },
    ]}
    data-walk="segmented-why"
  />
</Row>

<Row name="chips">
  <Chips label="Events" items={SCOPES} bind:value={scope} data-measure="chips" data-walk="chips-radio" />
  <Chips
    label="View"
    role="tabs"
    items={SCOPES}
    bind:value={view}
    controls="gallery-panel"
    data-walk="chips-tabs"
  />
</Row>

<Row name="select">
  <Select
    label="Archive after"
    items={LIMITS.map((value) => ({ value, label: value }))}
    bind:value={days}
    data-measure="select"
    data-walk="select"
  />
  <Select
    label="Account"
    bind:value={account}
    items={[
      { value: 'p', label: 'Claude Personal', detail: '9% left', leading: personal },
      { value: 'w', label: 'Claude Work', detail: 'Limit until 21:00', leading: work },
      { value: 'x', label: 'Codex Personal', leading: codex, why: 'It is signed out' },
    ]}
    add={{ label: 'Link an AI account', onselect: () => undefined }}
    data-walk="select-account"
  />
  <Select
    label="Git profile"
    placeholder="Choose a profile"
    bind:value={profile}
    width={170}
    groups={[
      { label: 'Yours', items: [{ value: 'pe', label: 'Personal', leading: ring }] },
      { label: 'This computer', items: [{ value: 'git', label: 'As Git is set up' }] },
    ]}
  />
  <Select label="Off" items={[{ value: 'a', label: 'PowerShell 7' }]} value="a" disabled />
  <Select
    label="Reason"
    items={[{ value: 'a', label: 'PowerShell 7' }]}
    value="a"
    why="Set by your organization"
    data-walk="select-why"
  />
  <Select label="Busy" items={[{ value: 'a', label: 'PowerShell 7' }]} value="a" busy />
</Row>

<Row name="slider">
  <Slider
    label="Zoom"
    min={0}
    max={100}
    step={10}
    bind:value={zoom}
    format={(n) => `${n} %`}
    data-walk="slider"
  />
  <Slider label="Off" min={0} max={1} step={0.1} value={0.3} disabled />
  <output class="text-caption text-muted tabular-nums">{zoom}</output>
</Row>

{#snippet personal()}<AccountAvatar letter="P" color={ACCOUNTS[0]} size={18} />{/snippet}
{#snippet work()}<AccountAvatar letter="W" color={ACCOUNTS[1]} size={18} />{/snippet}
{#snippet codex()}<AccountAvatar letter="X" color={ACCOUNTS[3]} size={18} />{/snippet}
{#snippet ring()}<ProfileRing initials="Pe" color={RINGS[0]} size={18} />{/snippet}
