<script lang="ts">
  // DEV ONLY: buttons in every look, size and state.
  import {
    AccountAvatar,
    Button,
    Divider,
    IconButton,
    PanelButton,
    Pressable,
    Spinner,
    type ButtonProps,
    type IconButtonProps,
  } from '$lib/components/ui';
  import {
    ArrowLeft,
    Branch,
    Ellipsis,
    PanelAgents,
    PanelChanges,
    PanelContext,
    PanelFiles,
    Plus,
    Search,
    SplitView,
    Stop,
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
    'link',
  ];
  const SIZES: readonly NonNullable<ButtonProps['size']>[] = ['md', 'sm', 'strip', 'chip'];
  const ICON_SIZES: readonly NonNullable<IconButtonProps['size']>[] = ['xs', 'sm', 'md', 'lg'];
  const PRESSED = 'hover active';

  let presses = $state(0);
  let wrap = $state(false);
  let panel = $state<string | null>(null);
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
    <IconButton label="Search" icon={Search} {size} variant="primary" keys={['Ctrl', 'K']} />
  </Row>
{/each}

<Row name="panel buttons">
  <span class="flex items-center gap-0.5 px-3 py-2 surface-side">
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
    <PanelButton label="Files" icon={PanelFiles} on={false} onclick={() => undefined} data-force="hover" />
  </span>
</Row>

<Row name="spinner">
  <span data-measure="spinner-9"><Spinner size={9} /></span>
  <span data-measure="spinner-12"><Spinner size={12} /></span>
  <span data-measure="spinner-16"><Spinner size={16} /></span>
  <span data-measure="spinner-22"><Spinner size={22} /></span>
</Row>

<Row name="pressable">
  <!-- A shape of an area's own: a Git tool. -->
  <span class="flex items-center p-1 surface-side">
    <Pressable
      class="grid min-w-[50px] justify-items-center gap-[3px] rounded-sm px-[9px] py-1.5 text-caption leading-[1.2] text-muted over:bg-hover over:text-fg"
    >
      <ArrowLeft size={17} />Undo
    </Pressable>
    <Pressable
      why="Nothing to redo"
      class="grid min-w-[50px] justify-items-center gap-[3px] rounded-sm px-[9px] py-1.5 text-caption leading-[1.2] text-muted over:bg-hover over:text-fg"
    >
      <Ellipsis size={17} />Redo
    </Pressable>
    <Divider vertical data-measure="divider-vertical" />
    <Pressable
      busy
      class="grid min-w-[50px] justify-items-center gap-[3px] rounded-sm px-[9px] py-1.5 text-caption leading-[1.2] text-muted over:bg-hover over:text-fg"
    >
      <Spinner size={16} />Fetch
    </Pressable>
  </span>
</Row>
