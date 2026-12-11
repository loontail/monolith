<script lang="ts">
  // DEV ONLY: buttons in every look, size and state; the split button and the rows of Find's
  // Filters too.
  import FindChip from '$lib/components/git/find/FindChip.svelte';
  import {
    AccountAvatar,
    Button,
    CopyButton,
    Divider,
    IconButton,
    Menu,
    PanelButton,
    Pressable,
    Select,
    Spinner,
    SplitButton,
    Switch,
    TabClose,
    type ButtonProps,
    type IconButtonProps,
  } from '$lib/components/ui';
  import {
    ArrowLeft,
    ArrowUp,
    Branch,
    Ellipsis,
    GitCommitHorizontal,
    Grid3x3,
    PanelAgents,
    PanelChanges,
    PanelContext,
    PanelFiles,
    Plus,
    Search,
    SplitView,
    Stop,
    Trash2,
    User,
    X,
  } from '$lib/components/ui/icons';
  import { ACCOUNTS } from './colors';
  import Row from './Row.svelte';

  const VARIANTS: readonly NonNullable<ButtonProps['variant']>[] = [
    'primary',
    'quiet',
    'ghost',
    'outline',
    'danger',
    'ghostDanger',
    'words',
    'link',
  ];
  const SIZES: readonly NonNullable<ButtonProps['size']>[] = ['lg', 'md', 'sm', 'strip', 'chip'];
  const ICON_SIZES: readonly NonNullable<IconButtonProps['size']>[] = ['xs', 'row', 'sm', 'md', 'lg'];
  const PRESSED = 'hover active';

  /** The states of a button, forced or as props. */
  const STATES = [
    {},
    { 'data-force': 'hover' },
    { 'data-force': PRESSED },
    { 'data-force': 'focus-visible' },
    { 'aria-expanded': 'true' },
    { disabled: true },
    { why: 'Set by your organization' },
    { busy: true },
  ] as const;
  const TABS = [{ name: 'Rest' }, { name: 'On', on: true }, { name: 'Focus', force: 'focus-visible' }];

  let presses = $state(0);
  let wrap = $state(false);
  let panel = $state<string | null>(null);
  let closed = $state(0);
  const turn = (name: string) => () => (panel = panel === name ? null : name);
</script>

{#each VARIANTS as variant (variant)}
  <Row name={variant}>
    <Button {variant} onclick={() => presses++} data-walk="button-{variant}">Rest</Button>
    <Button {variant} data-force="hover">Hover</Button>
    <Button {variant} data-force={PRESSED}>Pressed</Button>
    <Button {variant} data-force="focus-visible">Focus</Button>
    <Button {variant} aria-expanded="true">Open</Button>
    <Button {variant} disabled>Off</Button>
    <Button {variant} why="Set by your organization">Why</Button>
    <Button {variant} busy>Busy</Button>
  </Row>
{/each}

{#each SIZES as size (size)}
  <Row name="size {size}">
    <Button {size} variant="primary" data-measure="button-{size}">Commit</Button>
    <Button {size} icon={Plus}>Add</Button>
    <Button {size} variant="outline" chevron>30 days</Button>
    <Button {size} variant="ghost" icon={Branch} chevron>main</Button>
    <Button {size} chevron>
      {#snippet leading()}<AccountAvatar letter="W" color={ACCOUNTS[1]} size={18} />{/snippet}
      Claude Work
    </Button>
    <Button {size} variant="ghost" chevron class="max-w-[120px]">
      <span class="truncate">task/a-name-that-does-not-fit</span>
    </Button>
    <Button {size} icon={Plus} busy>Adding</Button>
  </Row>
{/each}

<Row name="pill">
  <Button size="sm" chevron pill data-measure="button-pill">
    {#snippet leading()}<AccountAvatar letter="W" color={ACCOUNTS[1]} size={20} />{/snippet}
    Claude Work <span class="font-normal text-muted">Team</span>
  </Button>
  <Button size="sm" chevron pill class="max-w-[160px]">
    {#snippet leading()}<AccountAvatar letter="P" color={ACCOUNTS[0]} size={20} />{/snippet}
    <span class="min-w-0 truncate">Claude Personal of the western office</span>
    <span class="shrink-0 text-attention tabular-nums">9% left</span>
  </Button>
</Row>

<Row name="full, hint, toggle">
  <span class="grid w-full gap-2">
    <Button variant="primary" full>Commit</Button>
    <Button variant="danger" full>Stop this agent</Button>
  </span>
  <Button variant="primary" hint="Ctrl Enter">Allow once</Button>
  <Button variant="ghost" pressed={wrap} onclick={() => (wrap = !wrap)} data-walk="button-toggle">
    Wrap
  </Button>
  <output class="text-caption text-muted" data-out="presses">{presses}</output>
</Row>

<Row name="in an open row">
  <span class="flex gap-2 p-3 surface-detail">
    <Button size="sm">Reconnect</Button>
    <Button size="sm" variant="ghost">Turn off here</Button>
  </span>
</Row>

<Row name="on">
  {#each ['ghost', 'outline'] as const as variant (variant)}
    <Button {variant} pressed>On</Button>
    <Button {variant} pressed data-force="hover">On, hover</Button>
    <Button {variant} pressed data-force="focus-visible">On, focus</Button>
    <Button {variant} pressed disabled>On, off</Button>
  {/each}
</Row>

<Row name="split">
  {#each [{ label: 'Commit' }, { label: 'Committed', done: true }, { label: 'Commit', off: 'Write a message', marked: true }] as split (split.label + (split.off ?? ''))}
    <span class="flex w-[220px]">
      <SplitButton
        icon={GitCommitHorizontal}
        label={split.label}
        done={split.done}
        off={split.off}
        marked={split.marked}
        more="Commit options"
        menu={commitMenu}
      />
    </span>
  {/each}
</Row>

<!-- The rows of Find's Filters: empty, set, and each under the pointer. -->
<Row name="find filters">
  {#each [{ value: '' }, { value: 'Kim' }, { value: '', force: 'hover' }, { value: 'Kim', force: 'hover' }] as chip, i (i)}
    <span class="flex w-[232px] flex-col" data-force={chip.force} data-force-on="[data-find-chip]">
      <FindChip id="author-{i}" icon={User} label="Author" value={chip.value} onclear={() => undefined}>
        <span>Authors</span>
      </FindChip>
    </span>
  {/each}
</Row>

<!-- A running button is as wide as it was. -->
{#each [false, true] as busy (busy)}
  <Row name={busy ? 'busy' : 'at rest'}>
    <Button {busy} variant="primary" data-same="words">Commit</Button>
    <Button {busy} variant="primary" hint="Ctrl Enter" data-same="hint">Allow once</Button>
    <Button {busy} variant="danger" data-same="danger">Delete</Button>
    <Button {busy} variant="link" data-same="link">Open</Button>
    {#each SIZES as size (size)}
      <Button {busy} {size} icon={Plus} data-same="icon-{size}">Add</Button>
      <Button {busy} {size} variant="outline" chevron data-same="chevron-{size}">30 days</Button>
    {/each}
    <Button {busy} size="sm" chevron data-same="leading">
      {#snippet leading()}<AccountAvatar letter="W" color={ACCOUNTS[1]} size={18} />{/snippet}
      Claude Work
    </Button>
    <Button {busy} size="chip" variant="ghost" class="max-w-[90px]" data-same="cut">
      <span class="truncate">a-name-that-does-not-fit</span>
    </Button>
    <Select
      {busy}
      label="Account"
      value="w"
      items={[{ value: 'w', label: 'Claude Work', leading: work }]}
      onchange={() => undefined}
      data-same="select-leading"
    />
    <Select
      {busy}
      label="Shell"
      value="a"
      items={[{ value: 'a', label: 'PowerShell 7' }]}
      onchange={() => undefined}
      data-same="select"
    />
    <Switch {busy} label="Saving" checked onchange={() => undefined} data-same="switch" />
    <IconButton {busy} label="Search" icon={Search} data-same="icon" />
  </Row>
{/each}

{#each ICON_SIZES as size (size)}
  <Row name="icon {size}">
    <IconButton label="Close" icon={X} {size} data-measure="icon-{size}" data-walk="icon-{size}" />
    <IconButton label="Close" icon={X} {size} data-force="hover" />
    <IconButton label="Close" icon={X} {size} data-force={PRESSED} />
    <IconButton label="Close" icon={X} {size} data-force="focus-visible" />
    <IconButton label="Beside the chat" icon={SplitView} {size} active />
    <IconButton label="Close" icon={X} {size} disabled />
    <IconButton label="Close" icon={X} {size} why="Another program holds it" />
    <IconButton label="Close" icon={X} {size} busy />
    <IconButton label="Stop" icon={Stop} {size} variant="outline" />
    <IconButton label="Grid" icon={Grid3x3} {size} variant="toggle" active />
    <IconButton label="Filters" icon={Grid3x3} {size} variant="switch" active />
    <IconButton label="Search" icon={Search} {size} variant="primary" keys={['Ctrl', 'K']} />
  </Row>
{/each}

<Row name="copy">
  <CopyButton text="cargo test" label="Copy command" size="xs" />
  <CopyButton text="cargo test" label="Copy command" size="sm" />
  <CopyButton text="cargo test" label="Copy command" />
  <CopyButton text="all of the log" words="ghost" size="sm" />
  <CopyButton text="ssh-ed25519 AAAA" label="Copy public key" words="outline" size="sm" />
  <CopyButton text="9f3c2a1d" label="Copy the hash"><span class="mono">9f3c2a1</span></CopyButton>
</Row>

{#each ['outline', 'primary'] as const as variant (variant)}
  <Row name="icon {variant}">
    {#each STATES as state, i (i)}
      <IconButton label="Send" icon={ArrowUp} size="lg" {variant} {...state} />
    {/each}
  </Row>
{/each}

<Row name="icon danger">
  {#each STATES as state, i (i)}
    <IconButton label="Drop" icon={Trash2} size="sm" variant="danger" {...state} />
  {/each}
</Row>

<Row name="panel buttons">
  <span class="flex items-center gap-0.5 px-3 py-2 surface-frame">
    <PanelButton
      label="Agents"
      icon={PanelAgents}
      mark="working"
      on={panel === 'agents'}
      onclick={turn('agents')}
      data-measure="panel-button"
      data-walk="panel-button"
    />
    <PanelButton
      label="Changes"
      icon={PanelChanges}
      mark={null}
      on={panel === 'changes'}
      onclick={turn('changes')}
    />
    <PanelButton label="Files" icon={PanelFiles} on onclick={() => undefined} />
    <PanelButton label="Context" icon={PanelContext} mark="needsYou" on={false} onclick={() => undefined} />
    <PanelButton label="Context" icon={PanelContext} mark="failed" on onclick={() => undefined} />
  </span>
</Row>
<Row name="their states">
  <span class="flex items-center gap-0.5 px-3 py-2 surface-frame">
    {#each [false, true] as on (on)}
      <PanelButton label="Files" icon={PanelFiles} {on} onclick={() => undefined} />
      {#each ['hover', PRESSED, 'focus-visible'] as force (force)}
        <PanelButton label="Files" icon={PanelFiles} {on} onclick={() => undefined} data-force={force} />
      {/each}
      <PanelButton label="Files" icon={PanelFiles} {on} onclick={() => undefined} disabled />
    {/each}
  </span>
</Row>

<Row name="spinner">
  <span data-measure="spinner-9"><Spinner size={9} /></span>
  <span data-measure="spinner-12"><Spinner size={12} /></span>
  <span data-measure="spinner-16"><Spinner size={16} /></span>
  <span data-measure="spinner-22"><Spinner size={22} /></span>
</Row>

<Row name="pressable">
  <!-- A shape of an area's own: a Git tool, on the sheet. -->
  <span class="flex items-center p-1 surface-ground">
    <Pressable
      class="grid min-w-[50px] justify-items-center gap-[3px] rounded-sm px-[9px] py-1.5 text-caption leading-[1.2] text-muted over:bg-hover over:text-fg"
    >
      <ArrowLeft size={16} />Undo
    </Pressable>
    <Pressable
      why="Nothing to redo"
      class="grid min-w-[50px] justify-items-center gap-[3px] rounded-sm px-[9px] py-1.5 text-caption leading-[1.2] text-muted over:bg-hover over:text-fg"
    >
      <Ellipsis size={16} />Redo
    </Pressable>
    <Divider vertical data-measure="divider-vertical" />
    <Pressable
      busy
      class="grid min-w-[50px] justify-items-center gap-[3px] rounded-sm px-[9px] py-1.5 text-caption leading-[1.2] text-muted over:bg-hover over:text-fg"
    >
      <Spinner size={16} />Fetch
    </Pressable>
  </span>
  <!-- In a box that clips: the focus is inside. -->
  <span class="flex overflow-hidden rounded-md border border-line">
    {#each TABS as tab (tab.name)}
      <Pressable
        inset
        pressed={tab.on ?? false}
        class="inline-flex h-control items-center px-3 text-label leading-font text-muted over:bg-hover over:text-fg aria-pressed:bg-selected aria-pressed:text-fg"
        data-force={tab.force}
      >
        {tab.name}
      </Pressable>
    {/each}
  </span>
</Row>

<Row name="tab close">
  <!-- A tab's close mark: for the pointer only, the tab is the control (Delete closes it). -->
  <span class="flex items-center gap-1 p-1 surface-frame" role="tablist" aria-label="Tabs">
    {#each [{ name: 'session.rs' }, { name: 'Hover', force: 'hover' }, { name: 'Pressed', force: PRESSED }] as tab (tab.name)}
      <span
        role="tab"
        tabindex="-1"
        aria-selected={tab.force === undefined}
        aria-label={tab.name}
        aria-keyshortcuts="Delete"
        class="flex h-[30px] items-center gap-2 rounded-sm bg-selected pr-[5px] pl-[11px] text-fg corner-sm nested-[5px]"
      >
        {tab.name}
        <TabClose onclose={() => closed++} data-measure="tab-close" data-force={tab.force} />
      </span>
    {/each}
  </span>
  <span class="text-label text-muted" data-out="closed">{closed}</span>
</Row>

{#snippet work()}<AccountAvatar letter="W" color={ACCOUNTS[1]} size={18} />{/snippet}
{#snippet commitMenu()}
  <Menu.Content side="top" align="end" width={240} label="Commit options">
    <Menu.Item onselect={() => undefined}>Amend the last commit</Menu.Item>
  </Menu.Content>
{/snippet}
