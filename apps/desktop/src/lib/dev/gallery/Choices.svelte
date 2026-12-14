<script lang="ts">
  // DEV ONLY: controls that choose, in every state.
  import {
    AccountAvatar,
    Checkbox,
    ChoiceTiles,
    ChipButton,
    Chips,
    ChipToggle,
    ColorDots,
    GlyphTiles,
    ProfileRing,
    Radio,
    RadioGroup,
    Segmented,
    Select,
    Slider,
    Switch,
    Timeline,
    type Choice,
  } from '@monolith/design-system';
  import { Bot, Eye, Terminal } from '@monolith/design-system/icons';
  import { MARK_GLYPHS } from '@monolith/design-system/identity';
  import { ACCOUNTS, RINGS } from './colors';
  import { LONG } from './long';
  import Row from './Row.svelte';

  type Scope = 'all' | 'problems' | 'mine';
  const SCOPES: readonly Choice<Scope>[] = [
    { value: 'all', label: 'All' },
    { value: 'problems', label: 'Problems' },
    { value: 'mine', label: 'Mine', why: 'Sign in to see yours' },
  ];
  /** More than a menu shows at once. */
  const MANY = Array.from({ length: 30 }, (_, i) => ({ value: `${i + 1}`, label: `Choice ${i + 1}` }));
  const STATES = ['hover', 'hover active', 'focus-visible'] as const;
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
  let replace = $state(false);
  let size = $state<'small' | 'normal' | 'large'>('normal');
  let wanted = $state<'one' | 'two'>('one');
  let tile = $state<'chat' | 'terminal' | 'bot'>('chat');
  let days = $state('30 days');
  let account = $state<'p' | 'w' | 'x'>('p');
  let profile = $state<string | null>(null);
  let color = $state<string>(RINGS[1]);
  let glyph = $state<string>('rocket');
  let zoom = $state(40);
  let far = $state('25');
  let none = $state<'one' | 'two' | 'three' | null>(null);
  let steps = $state(0);
  let played = $state(19);
  /** The listener of a control that stays as it is. */
  const keep = () => undefined;
</script>

<Row name="switch">
  <Switch label="Checklist" bind:checked={on} data-measure="switch" data-walk="switch" />
  <Switch label="Off" checked={false} onchange={() => undefined} data-measure="switch" />
  <Switch label="Focus" checked data-force="focus-visible" />
  <Switch label="Focus, off" checked={false} data-force="focus-visible" />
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
  <Checkbox checked="mixed" disabled>Mixed, off</Checkbox>
  <Checkbox checked="mixed" why="It has unpushed commits">Mixed, reason</Checkbox>
</Row>
<Row name="checkbox sm">
  <Checkbox size="sm" bind:checked={box} data-measure="checkbox-sm">Amend</Checkbox>
  <Checkbox size="sm" bind:checked={part}>Some</Checkbox>
  <Checkbox size="sm" checked={false}>Remember</Checkbox>
  <Checkbox size="sm" checked disabled>Off</Checkbox>
  <Checkbox size="sm" checked={false} data-force="focus-visible">Focus</Checkbox>
</Row>
<Row name="checkbox, long">
  <span class="w-[200px]">
    <Checkbox checked>Delete the branch too, here and on the server it was pushed to</Checkbox>
  </span>
  <span class="w-[258px]" data-narrow><Checkbox checked={false}>{LONG}</Checkbox></span>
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
<Row name="its states">
  <!-- Nothing is chosen yet: the arrows choose. -->
  <RadioGroup
    label="Nothing chosen"
    bind:value={none}
    items={[
      { value: 'one', label: 'One' },
      { value: 'two', label: 'Two' },
      { value: 'three', label: 'Three', why: 'Not now' },
    ]}
    class="min-w-[100px]"
    data-walk="radio-none"
  />
  <RadioGroup
    label="Focus"
    value="a"
    onchange={keep}
    items={[
      { value: 'a', label: 'Chosen' },
      { value: 'b', label: 'Focus', detail: 'A second line', icon: Eye },
    ]}
    class="min-w-[130px]"
    data-force="focus-visible"
    data-force-on="[role='radio']:nth-child(2)"
  />
  <RadioGroup
    label="Off"
    disabled
    value="a"
    items={[
      { value: 'a', label: 'Chosen, off' },
      { value: 'b', label: 'Off' },
    ]}
    class="min-w-[130px]"
  />
</Row>
<Row name="radio, long">
  <span class="w-[258px]" data-narrow>
    <RadioGroup
      label="Long"
      value="a"
      onchange={keep}
      items={[
        { value: 'a', label: LONG, detail: LONG, icon: Eye },
        { value: 'b', label: 'Plain words that are too long for one line of it', icon: Bot },
      ]}
    />
  </span>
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
<Row name="its states">
  <ChoiceTiles
    label="Hover and off"
    columns={3}
    class="w-full"
    value="a"
    onchange={keep}
    items={[
      { value: 'a', label: 'Chosen', icon: Eye },
      { value: 'b', label: 'Hover', icon: Terminal },
      { value: 'c', label: 'Off', icon: Bot, disabled: true },
    ]}
    data-force="hover"
    data-force-on="[role='radio']:nth-child(2)"
  />
  <ChoiceTiles
    label="One column"
    columns={1}
    class="w-[220px]"
    value="a"
    onchange={keep}
    items={[
      { value: 'a', label: 'Chosen', icon: Eye },
      { value: 'b', label: 'Focus', icon: Terminal },
    ]}
    data-force="focus-visible"
    data-force-on="[role='radio']:nth-child(2)"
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
  {#each STATES as force (force)}
    <Segmented
      label="States"
      value="one"
      onchange={keep}
      items={[
        { value: 'one', label: 'On' },
        { value: 'two', label: force === 'focus-visible' ? 'Focus' : 'Hover' },
        { value: 'three', label: 'Off', disabled: true },
      ]}
      data-force={force}
      data-force-on="[role='radio']:nth-child(2)"
    />
  {/each}
</Row>

<Row name="chips">
  <Chips label="Events" items={SCOPES} bind:value={scope} data-measure="chips" data-walk="chips-radio" />
  <Chips label="View" role="tabs" items={SCOPES} bind:value={view} data-walk="chips-tabs" />
  {#each ['tabs', 'radio'] as const as role (role)}
    {#each ['hover', 'focus-visible'] as force (force)}
      <Chips
        label="States"
        {role}
        value="one"
        onchange={keep}
        items={[
          { value: 'one', label: 'On', icon: Eye },
          { value: 'two', label: force === 'hover' ? 'Hover' : 'Focus' },
          { value: 'three', label: 'Off', disabled: true },
        ]}
        data-force={force}
        data-force-on="button:nth-child(2)"
      />
    {/each}
  {/each}
</Row>

<Row name="chip toggles">
  <ChipToggle
    label="Replace"
    keys={['Ctrl', 'H']}
    pressed={replace}
    onchange={(next) => (replace = next)}
    data-measure="chip-toggle"
    data-walk="chip-toggle"
  />
  <ChipToggle label="Filter" pressed onchange={keep} />
  {#each ['hover', 'focus-visible'] as force (force)}
    <ChipToggle
      label={force === 'hover' ? 'Hover' : 'Focus'}
      pressed={false}
      onchange={keep}
      data-force={force}
    />
    <ChipToggle
      label={force === 'hover' ? 'On, hover' : 'On, focus'}
      pressed
      onchange={keep}
      data-force={force}
    />
  {/each}
  <ChipToggle label="Off" disabled onchange={keep} />
</Row>

<Row name="chip buttons">
  <Segmented
    label="Layout"
    size="sm"
    value="unified"
    onchange={keep}
    items={[
      { value: 'unified', label: 'Unified' },
      { value: 'split', label: 'Split' },
    ]}
    data-measure="segmented-sm"
  />
  <ChipButton label="Edit" onclick={() => {}} data-measure="chip-button" />
  <ChipButton label="Blame" onclick={() => {}} />
  <ChipToggle label="History" pressed onchange={keep} />
</Row>

<Row name="select">
  <Select
    label="Keep for"
    items={LIMITS.map((value) => ({ value, label: value }))}
    bind:value={days}
    data-measure="select"
    data-walk="select"
  />
  <Select
    label="Account"
    bind:value={account}
    items={[
      { value: 'p', label: 'Claude Personal', detail: '9% left' },
      { value: 'w', label: 'Claude Work', detail: 'Limit until 21:00' },
      { value: 'x', label: 'Team Shared', why: 'It is signed out' },
    ]}
    mark={avatar}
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
<Row name="its states">
  {#each STATES as force (force)}
    <Select label="State" items={MANY} value="1" onchange={keep} data-force={force} />
  {/each}
  <!-- Its choice is past the rows that are seen at once. -->
  <Select label="Many" items={MANY} bind:value={far} data-walk="select-far" />
  <Select label="Nothing" items={[]} placeholder="None" data-walk="select-empty" />
  <Select
    label="One group"
    placeholder="Choose"
    groups={[
      { label: 'Yours', items: [] },
      { label: 'This computer', items: [{ value: 'git', label: 'As Git is set up' }] },
    ]}
    data-walk="select-group"
  />
  <Select
    label="Accounts"
    value="10"
    onchange={keep}
    items={MANY.slice(0, 12).map((item) => ({ ...item, detail: '9% left', leading: work }))}
    data-walk="select-tall"
  />
</Row>
<Row name="in a row">
  <!-- A row of Settings: what is chosen may be long. -->
  <span class="flex w-[400px] items-center gap-[13px] rounded-md border border-line p-3.5" data-narrow>
    <span class="flex-1 shrink-0">Account</span>
    <Select
      label="Account"
      value="w"
      onchange={keep}
      items={[
        {
          value: 'w',
          label: 'Claude account of the whole engineering department in the western office (shared)',
          leading: work,
        },
      ]}
    />
  </span>
</Row>

<Row name="colours">
  <ColorDots
    label="Colour"
    items={RINGS.map((value, i) => ({ value, label: `Colour ${i + 1}` }))}
    bind:value={color}
    data-measure="color-dots"
  />
</Row>

<Row name="signs">
  <GlyphTiles
    label="Icon"
    items={MARK_GLYPHS.slice(0, 16).map((value) => ({ value, label: value }))}
    bind:value={glyph}
    round
    data-measure="glyph-tiles"
  >
    {#snippet mark(g)}<AccountAvatar letter="W" glyph={g} color={ACCOUNTS[1]} size={26} />{/snippet}
  </GlyphTiles>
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
  <Slider label="Focus" min={0} max={1} step={0.1} value={0.6} data-force="focus-visible" />
  <!-- A parent that does not take the change: the thumb must not move. -->
  <Slider label="Refused" min={0} max={100} value={30} onchange={() => steps++} data-walk="slider-refused" />
  <output class="text-caption text-muted tabular-nums" data-out="steps">{steps}</output>
  <Slider label="Off" min={0} max={1} step={0.1} value={0.3} disabled />
  <output class="text-caption text-muted tabular-nums">{zoom}</output>
  <Slider label="Volume" min={0} max={1} step={0.05} value={0.7} vertical />
</Row>

<Row name="timeline">
  <Timeline
    label="Position"
    value={played}
    max={63}
    buffered={[[0, 36]]}
    format={(s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`}
    onseek={(s) => (played = s)}
    class="w-64"
    data-walk="timeline"
  />
  <Timeline label="Not known yet" value={0} max={0} format={() => '0:00'} onseek={keep} class="w-40" />
</Row>

{#snippet avatar(value: string, size: 18 | 24)}
  {@const [letter, color] =
    value === 'p' ? ['P', ACCOUNTS[0]] : value === 'w' ? ['W', ACCOUNTS[1]] : ['T', ACCOUNTS[3]]}
  <AccountAvatar {letter} {color} {size} />
{/snippet}
{#snippet work()}<AccountAvatar letter="W" color={ACCOUNTS[1]} size={18} />{/snippet}
{#snippet ring()}<ProfileRing initials="Pe" color={RINGS[0]} size={18} />{/snippet}
