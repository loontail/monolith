<script lang="ts">
  // DEV ONLY: controls exactly as the reference draws them; scripts/ui/sizes.mjs has the widths
  // measured there.
  import {
    AccountAvatar,
    BrandMark,
    Button,
    Checkbox,
    Chips,
    ChoiceTiles,
    HostBadge,
    IconButton,
    Input,
    Keys,
    PanelButton,
    Plate,
    ProfileRing,
    ProgressBar,
    RefPill,
    SearchField,
    Segmented,
    Select,
    StateMark,
    Switch,
  } from '$lib/components/ui';
  import {
    ArrowUp,
    Branch,
    Ellipsis,
    Folder,
    PanelAgents,
    PanelChanges,
    PanelContext,
    PanelFiles,
    Paperclip,
    Sparkle,
    Stop,
    Terminal,
    Video,
  } from '$lib/components/ui/icons';
  import { ACCOUNTS } from './colors';
  import Row from './Row.svelte';

  const MODES = [
    { value: 'ask', label: 'Ask first' },
    { value: 'edits', label: 'Accept edits' },
    { value: 'plan', label: 'Plan' },
  ] as const;
  const FONTS = [
    { value: 'geistMono', label: 'Geist Mono' },
    { value: 'consolas', label: 'Consolas' },
  ] as const;

  let panel = $state<string | null>('agents');
  let mode = $state<'ask' | 'edits' | 'plan'>('ask');
  let font = $state<'geistMono' | 'consolas'>('geistMono');
  let size = $state<'small' | 'normal' | 'large'>('normal');
  let pull = $state<'merge' | 'rebase'>('rebase');
  let view = $state<'edit' | 'diff' | 'blame'>('diff');
  let open = $state<'chat' | 'terminal'>('chat');
  let host = $state<'github' | 'gitlab' | 'bitbucket' | 'gitea'>('gitlab');
  let theme = $state<'dark' | 'light' | 'system'>('dark');
  let tray = $state(true);
  let start = $state(false);
  let amend = $state(false);
  let remember = $state(false);
</script>

<Row name="work, header">
  <span class="flex items-center gap-2 text-title font-semibold"><BrandMark />Monolith</span>
  <Button size="sm" chevron data-measure="drawn-account-chip">
    {#snippet leading()}<AccountAvatar letter="P" color={ACCOUNTS[0]} size={18} />{/snippet}
    Claude Personal
    <span class="text-attention tabular-nums">9% left</span>
  </Button>
  <IconButton label="Chat menu" icon={Ellipsis} data-measure="drawn-chat-menu" />
  <span class="flex gap-0.5">
    <PanelButton
      label="Agents"
      icon={PanelAgents}
      mark="working"
      on={panel === 'agents'}
      onclick={() => (panel = panel === 'agents' ? null : 'agents')}
      data-measure="drawn-panel-button"
    />
    <PanelButton
      label="Changes"
      icon={PanelChanges}
      on={panel === 'changes'}
      onclick={() => (panel = panel === 'changes' ? null : 'changes')}
    />
    <PanelButton
      label="Files"
      icon={PanelFiles}
      on={panel === 'files'}
      onclick={() => (panel = panel === 'files' ? null : 'files')}
    />
    <PanelButton
      label="Context"
      icon={PanelContext}
      mark="needsYou"
      on={panel === 'context'}
      onclick={() => (panel = panel === 'context' ? null : 'context')}
    />
  </span>
  <Button variant="ghost" size="sm" data-measure="drawn-stop-all">Stop all</Button>
</Row>

<Row name="new, composer">
  <span class="grid gap-1.5">
    <span class="flex items-end gap-1 rounded-xl border border-edge surface-card p-[7px]">
      <IconButton label="Attach" icon={Paperclip} />
      <span class="w-60"></span>
      <IconButton
        label="Stop"
        icon={Stop}
        iconSize={14}
        size="lg"
        variant="outline"
        round
        data-measure="drawn-stop"
      />
      <IconButton label="Send" icon={ArrowUp} size="lg" variant="primary" round data-measure="drawn-send" />
    </span>
    <span class="flex flex-wrap items-center gap-1">
      <Button variant="outline" size="chip" icon={Folder} chevron data-measure="drawn-project">atlas</Button>
      <Button variant="outline" size="chip" chevron data-measure="drawn-new-account">
        {#snippet leading()}<AccountAvatar letter="P" color={ACCOUNTS[0]} size={18} />{/snippet}
        Personal
        <span class="text-attention tabular-nums">9% left</span>
      </Button>
      <Plate chevron detail="Medium" data-measure="drawn-model">Opus 5.5</Plate>
      <Plate chevron data-measure="drawn-mode">Ask first</Plate>
      <Plate chevron tone="attention">Bypass</Plate>
      <Plate pressed={false} data-measure="drawn-ultracode">Ultracode</Plate>
      <Plate pressed>Ultracode</Plate>
      <Plate pressed={false} held>Ultracode</Plate>
    </span>
    <!-- Its states: a change for the next message (the dot), one on its way, the switch's short name
         (a narrow row), and one that cannot be had now. -->
    <span class="flex flex-wrap items-center gap-1">
      <Plate chevron detail="High" later>Opus 5.5</Plate>
      <Plate pressed later>Ultracode</Plate>
      <Plate chevron busy>Opus 5.5</Plate>
      <Plate pressed={false} busy>Ultracode</Plate>
      <Plate pressed aria-label="Ultracode">Ultra</Plate>
      <Plate pressed={false} aria-label="Ultracode">Ultra</Plate>
      <Plate chevron why="One moment: the last change is being applied">Ask first</Plate>
      <Plate pressed={false} why="Opus 5.5 only">Ultracode</Plate>
    </span>
  </span>
</Row>

<Row name="dec">
  <Button variant="primary" hint="Ctrl Enter" data-measure="drawn-allow">Allow once</Button>
  <Button data-measure="drawn-always">Always allow…</Button>
  <Button variant="danger" data-measure="drawn-deny">Deny</Button>
</Row>

<Row name="changes">
  <span class="grid w-[363px] gap-2.5 surface-side p-3.5">
    <span class="flex items-center gap-0.5">
      <Button variant="ghost" size="sm" icon={Branch} chevron data-measure="drawn-branch">main</Button>
      <span class="flex-1"></span>
      <Button variant="ghost" size="sm" data-measure="drawn-pull">Pull</Button>
      <Button size="sm" data-measure="drawn-push">Push</Button>
    </span>
    <span class="flex items-center gap-1">
      <Button variant="ghost" size="sm" chevron class="max-w-[170px]" data-measure="drawn-profile">
        {#snippet leading()}<ProfileRing initials="Pe" color={ACCOUNTS[0]} />{/snippet}
        <span class="truncate">Personal</span>
      </Button>
      <span class="flex-1"></span>
      <Checkbox size="sm" bind:checked={amend} data-measure="drawn-amend">Amend</Checkbox>
    </span>
    <Button variant="primary" full data-measure="drawn-commit">Commit</Button>
  </span>
</Row>

<Row name="weba">
  <span class="flex items-center gap-3 surface-card px-3 py-2">
    <Video size={18} class="text-attention" />
    <span class="flex text-muted">
      <Checkbox size="sm" bind:checked={remember} data-measure="drawn-remember">Remember</Checkbox>
    </span>
    <Button size="strip" data-measure="drawn-block">Block</Button>
    <Button variant="primary" size="strip" data-measure="drawn-allow-strip">Allow</Button>
  </span>
</Row>

<Row name="set, slook">
  <Switch label="Open when Windows starts" bind:checked={start} data-measure="drawn-switch-off" />
  <Switch label="Keep working in the tray" bind:checked={tray} data-measure="drawn-switch-on" />
  <Select label="Permissions" items={MODES} bind:value={mode} data-measure="drawn-select" />
  <Select label="Code font" items={FONTS} bind:value={font} data-measure="drawn-select-font" />
  <Segmented
    label="Size"
    items={[
      { value: 'small', label: 'Small' },
      { value: 'normal', label: 'Normal' },
      { value: 'large', label: 'Large' },
    ]}
    bind:value={size}
    data-measure="drawn-segmented"
  />
  <Segmented
    label="Pull"
    items={[
      { value: 'merge', label: 'Merge' },
      { value: 'rebase', label: 'Rebase' },
    ]}
    bind:value={pull}
    data-measure="drawn-segmented-two"
  />
</Row>

<Row name="slook, tiles">
  <ChoiceTiles
    label="Theme"
    columns={3}
    class="w-full"
    bind:value={theme}
    items={[
      { value: 'dark', label: 'Black', preview: black },
      { value: 'light', label: 'Fog', preview: fog },
      { value: 'system', label: 'System', preview: system },
    ]}
    data-measure="drawn-themes"
  />
</Row>

<Row name="tiles, slink">
  <ChoiceTiles
    label="What to open"
    class="w-[394px]"
    bind:value={open}
    items={[
      { value: 'chat', label: 'Chat', icon: Sparkle },
      { value: 'terminal', label: 'Terminal', icon: Terminal },
    ]}
    data-measure="drawn-tiles"
  />
  <Input value="Claude Side" class="w-[200px]" aria-label="Name" data-measure="drawn-name" />
</Row>

<Row name="shost">
  <ChoiceTiles
    label="Host"
    class="w-[474px]"
    bind:value={host}
    items={[
      { value: 'github', label: 'GitHub', leading: github },
      { value: 'gitlab', label: 'GitLab', leading: gitlab },
      { value: 'bitbucket', label: 'Bitbucket', leading: bitbucket },
      { value: 'gitea', label: 'Gitea, Forgejo', leading: gitea },
    ]}
    data-measure="drawn-hosts"
  />
</Row>

<Row name="chd, git, files">
  <Chips
    label="View"
    role="tabs"
    bind:value={view}
    items={[
      { value: 'edit', label: 'Edit' },
      { value: 'diff', label: 'Diff' },
      { value: 'blame', label: 'Blame' },
    ]}
    data-measure="drawn-chips"
  />
  <RefPill kind="head" name="main" data-measure="drawn-ref-head" />
  <RefPill kind="local" name="task/git-hunks" data-measure="drawn-ref-local" />
  <RefPill kind="remote" name="origin/main" data-measure="drawn-ref-remote" />
  <RefPill kind="tag" name="v0.4.0" data-measure="drawn-ref-tag" />
  <SearchField value="" placeholder="Filter" class="w-[207px]" data-measure="drawn-filter" />
</Row>

<Row name="skeys, sai">
  <Keys keys={['Ctrl', 'Shift', 'G']} data-measure="drawn-keys" />
  <ProgressBar value={38} width={120} label="5 hours" data-measure="drawn-bar" />
  <ProgressBar value={91} width={120} label="Week" />
  <StateMark state="working" data-measure="drawn-mark" />
  <AccountAvatar letter="P" color={ACCOUNTS[0]} size={44} data-measure="drawn-avatar" />
  <ProfileRing initials="Pe" color={ACCOUNTS[0]} size={44} data-measure="drawn-ring" />
</Row>

{#snippet github()}<HostBadge letter="G" />{/snippet}
{#snippet gitlab()}<HostBadge letter="L" />{/snippet}
{#snippet bitbucket()}<HostBadge letter="B" />{/snippet}
{#snippet gitea()}<HostBadge letter="F" />{/snippet}

{#snippet black()}
  <span class="flex h-full" data-theme="dark">
    <span class="w-[30%] border-r border-line surface-side"></span><span class="flex-1 surface-ground"></span>
  </span>
{/snippet}
{#snippet fog()}
  <span class="flex h-full" data-theme="light">
    <span class="w-[30%] surface-side"></span><span class="flex-1 surface-ground"></span>
  </span>
{/snippet}
{#snippet system()}
  <span class="relative block h-full overflow-hidden">
    {@render black()}
    <span class="slant absolute inset-0 surface-ground" data-theme="light"></span>
  </span>
{/snippet}

<style>
  .slant {
    clip-path: polygon(74% 0, 100% 0, 100% 100%, 55% 100%);
  }
</style>
