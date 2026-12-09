<script lang="ts">
  // DEV ONLY: cards and every row, at the width of a panel: on the sheet, where the panels stand; the
  // side bar's rows on the frame.
  import {
    AccountAvatar,
    AddRow,
    BarRow,
    Button,
    CardList,
    DetailRow,
    EmptyState,
    ErrorState,
    FileRow,
    IconButton,
    Input,
    ItemRow,
    KeyValueRow,
    KidList,
    KidRow,
    LoadingState,
    LogRow,
    MasterRow,
    NavRow,
    ProfileRing,
    RadioGroup,
    Segmented,
    Select,
    SettingRow,
    Switch,
    TreeRow,
  } from '$lib/components/ui';
  import {
    Clock,
    Ellipsis,
    Folder,
    Inbox,
    Minus,
    Plus,
    Search,
    Server,
    Sliders,
    Sparkle,
    Sun,
  } from '$lib/components/ui/icons';
  import { ACCOUNTS, RINGS } from './colors';
  import { LONG } from './long';

  let tray = $state(true);
  let mode = $state('ask');
  let pull = $state('rebase');
  let mcp = $state(true);
  let instructions = $state(false);
  let answer = $state<string | null>('two');
  let host = $state('');
  const nothing = () => undefined;
</script>

<div class="grid max-w-[363px] gap-[18px] surface-ground p-3.5">
  <CardList label="Working" hint="tokens" data-measure="card">
    <ItemRow
      mark="working"
      title="Trace how a session starts"
      detail="Reading lifecycle.rs"
      value="48k"
      hasKids
      data-measure="row-two"
      onclick={nothing}
    />
    <KidList>
      <KidRow mark="working" title="Read the manifests" value="10k" data-measure="kid" onclick={nothing} />
      <KidRow mark="done" title="Find the tests" value="6k" hasKids onclick={nothing} />
      <KidRow
        mark="working"
        title="Look at each of them, one after the other"
        value="1k"
        level={2}
        bars={[true]}
        last
        data-measure="kid-2"
        onclick={nothing}
      />
      <KidRow mark="failed" title="Count them" value="2k" last onclick={nothing} />
    </KidList>
    <ItemRow
      mark="working"
      title="Check resize callers"
      detail="Searching for size_for"
      value="31k"
      onclick={nothing}
    />
  </CardList>
  <CardList label="Background" busy>
    <ItemRow mark="working" title="npm run dev" mono data-measure="row-one" onclick={nothing} />
    <ItemRow icon={Clock} title="Check the build" value="20:15" selected onclick={nothing} />
    <ItemRow icon={Clock} title="Cancel the schedule" value="20:30" busy onclick={nothing} />
    <ItemRow title="Read again" busy onclick={nothing} />
    <ItemRow
      mark="failed"
      title="Draft the fix"
      detail="The folder is gone"
      detailTone="error"
      value="33k"
      onclick={nothing}
    />
  </CardList>
  <CardList label="Finished">
    {#snippet action()}<Button variant="ghost" size="sm">Clear</Button>{/snippet}
    <EmptyState scale="row" text="Nothing is running" data-measure="state-row" />
  </CardList>
  <CardList label="MCP servers" fold bind:open={mcp} mark="needsYou" data-measure="fold">
    <ItemRow
      size="compact"
      mark="done"
      title="issue-tracker"
      source="project"
      selected
      data-measure="row-compact"
      onclick={nothing}
    />
    <DetailRow data-measure="detail">Connected since 19:40</DetailRow>
    <ItemRow
      size="compact"
      mark="needsYou"
      title="database"
      source="account"
      status={{ text: 'Sign in again', tone: 'attention' }}
      chevron="right"
      onclick={nothing}
    />
    <ItemRow
      size="compact"
      mark="available"
      title="pdf"
      source="account"
      value="available"
      disabled
      onclick={nothing}
    />
    <ItemRow
      size="compact"
      mark="off"
      title="deploy"
      source="project"
      status={{ text: 'off', tone: 'muted' }}
    />
  </CardList>
  <CardList label="Instructions" fold bind:open={instructions}>
    <ItemRow size="compact" title="CLAUDE.md" source="project" />
  </CardList>
  <CardList label="Changes">
    {#snippet action()}<Button variant="ghost" size="sm">Stage all</Button>{/snippet}
    <FileRow
      status="M"
      name="session.rs"
      path="crates/runtime/src"
      added={42}
      removed={7}
      selected
      action={{ label: 'Stage', icon: Plus, onclick: nothing }}
      data-measure="file-row"
      onclick={nothing}
    />
    <FileRow
      status="A"
      name="resize.rs"
      path="crates/runtime/tests"
      added={31}
      removed={0}
      action={{ label: 'Stage', icon: Plus, onclick: nothing }}
      onclick={nothing}
    />
    <FileRow
      status="R"
      from="crates/runtime/src/a_module_with_a_rather_long_name.rs"
      name="another_module_with_a_rather_long_name.rs"
      path="crates/runtime/src/sessions/and/deeper"
      added={1}
      removed={1}
      action={{ label: 'Unstage', icon: Minus, busy: true, onclick: nothing }}
      onclick={nothing}
    />
    <FileRow status="!" name="logo.png" path="assets" binary onclick={nothing} />
  </CardList>
  <CardList label="Files">
    <FileRow
      status="M"
      name="session.rs"
      path="crates/runtime/src"
      added={42}
      removed={7}
      data-measure="file-row-plain"
      onclick={nothing}
    />
    <FileRow status="A" name="resize.rs" path="crates/runtime/tests" added={31} onclick={nothing} />
  </CardList>
  <CardList label="Context">
    <KeyValueRow name="Tokens" value="48.1k" data-measure="kv-row" />
    <KeyValueRow name="Parent" value="4f2a91c" mono />
    <KeyValueRow
      name="A name that is longer than the card is wide, so it is cut"
      value="and a value that is cut too, at the right end"
    />
    <KeyValueRow name="Author">
      <ProfileRing initials="Pe" color={RINGS[0]} size={20} /><span>Sam Reed</span>
    </KeyValueRow>
    <BarRow
      name="Messages"
      percent={14}
      value="22.1k"
      title="22,140 of 158,000 tokens"
      data-measure="bar-row"
    />
    <BarRow name="Used" percent={91} value="91%" />
    <BarRow name="Skills" percent={null} value="2.1k" />
  </CardList>
  <CardList label="Log">
    <LogRow
      time="19:40:02"
      kind="mcp"
      text="issue-tracker connected, 3 tools, 1.8 s"
      data-measure="log-row"
    />
    <LogRow time="19:40:07" kind="mcp" text="database needs sign-in" tone="attention" />
    <LogRow
      time="19:41:33"
      kind="hook"
      text="format.ps1 failed, exit code 1, C:\src\atlas\scripts\format.ps1"
      tone="error"
    />
  </CardList>
  <CardList label="Loading"><LoadingState scale="row" /></CardList>
  <CardList label="Failed">
    <ErrorState
      scale="row"
      text="The folder cannot be read"
      actions={[{ label: 'Try again', onclick: nothing }]}
    />
  </CardList>
</div>

<div class="grid max-w-[532px] gap-[22px]">
  <CardList label="Window" density="settings" data-measure="card-settings">
    <SettingRow label="Open when Windows starts" data-measure="setting">
      <Switch checked={false} />
    </SettingRow>
    <SettingRow label="Keep working in the tray"><Switch bind:checked={tray} /></SettingRow>
    <SettingRow label="Permissions" data-measure="setting-select">
      <Select
        bind:value={mode}
        label="Permissions"
        items={[
          { value: 'ask', label: 'Ask first' },
          { value: 'edits', label: 'Accept edits' },
        ]}
      />
    </SettingRow>
    <SettingRow label="Pull">
      <Segmented
        bind:value={pull}
        label="Pull"
        items={[
          { value: 'merge', label: 'Merge' },
          { value: 'rebase', label: 'Rebase' },
        ]}
      />
    </SettingRow>
    <SettingRow
      label="Stay signed in"
      detail="Cookies are kept when the app closes"
      data-measure="setting-two"
    >
      <Switch checked />
    </SettingRow>
    <SettingRow label="Thinking summaries" detail="Not saved: the database is locked" detailTone="error">
      <Switch checked={false} />
    </SettingRow>
    <SettingRow icon={Server} label="issue-tracker" value="atlas" data-measure="setting-icon">
      <Switch checked />
      <IconButton label="More" icon={Ellipsis} />
    </SettingRow>
    <SettingRow label="Bash(cargo test:*)" mono value="All projects" />
    <SettingRow label="Server">
      <Input bind:value={host} placeholder="git.example.org" class="w-[200px]" />
    </SettingRow>
    <SettingRow label="Where its chats may continue" value="Claude Personal" onclick={nothing} />
    <AddRow label="Add a remote" data-measure="add-row" onclick={nothing} />
  </CardList>
  <CardList label="Account" density="settings">
    <KeyValueRow name="Plan" value="Max" density="settings" data-measure="kv-row-settings" />
    <KeyValueRow name="Organization" value="Atlas Labs" density="settings" />
    <KeyValueRow name="Profile folder" value="profiles/p1" mono density="settings">
      <IconButton label="Open the folder" icon={Folder} size="sm" />
    </KeyValueRow>
  </CardList>
  <CardList label="Needs you" density="page" data-measure="card-page">
    <ItemRow
      mark="needsYou"
      title="Run cargo test -p bridge?"
      detail="Review hook responses"
      onclick={nothing}
    >
      {#snippet trailing()}<AccountAvatar letter="W" color={ACCOUNTS[1]} size={20} />{/snippet}
    </ItemRow>
  </CardList>
  <RadioGroup bind:value={answer} label="Auth method" class="gap-0">
    <CardList>
      <ItemRow option="one" title="Device code" detail="Works on every machine" />
      <ItemRow option="two" title="Browser" detail="Opens the system browser" />
    </CardList>
  </RadioGroup>
</div>

<div class="grid max-w-[560px] grid-cols-[252px_224px] gap-6">
  <div class="grid content-start gap-px surface-frame p-2">
    <NavRow icon={Plus} label="New chat" data-measure="nav" onclick={nothing} />
    <NavRow icon={Search} label="Search" keys="Ctrl K" onclick={nothing} />
    <NavRow icon={Inbox} label="Inbox" count={2} onclick={nothing} />
    <NavRow mark="working" label="Map the session runtime" indent={30} onclick={nothing}>
      {#snippet trailing()}<AccountAvatar letter="P" color={ACCOUNTS[0]} size={16} />{/snippet}
    </NavRow>
    <NavRow
      mark="none"
      label="Fix flaky migration, a title that is too long"
      indent={30}
      selected
      onclick={nothing}
    >
      {#snippet trailing()}<AccountAvatar letter="W" color={ACCOUNTS[1]} size={16} />{/snippet}
    </NavRow>
    <NavRow label="Show all" indent={51} tone="muted" onclick={nothing} />
    <NavRow icon={Sliders} iconSize={16} label="General" selected onclick={nothing} />
    <NavRow icon={Sun} iconSize={16} label="Appearance" onclick={nothing} />
    <NavRow
      icon={Sparkle}
      iconSize={16}
      label="AI accounts"
      why="Set by your organization"
      onclick={nothing}
    />
  </div>
  <div class="grid content-start gap-px">
    <MasterRow label="Claude Personal" selected data-measure="master" onclick={nothing}>
      {#snippet leading()}<AccountAvatar letter="P" color={ACCOUNTS[0]} size={28} />{/snippet}
    </MasterRow>
    <MasterRow label="Claude Work" detail="Signed out" mark="needsYou" onclick={nothing}>
      {#snippet leading()}<AccountAvatar letter="W" color={ACCOUNTS[1]} size={28} />{/snippet}
    </MasterRow>
    <MasterRow icon={Folder} label="atlas" onclick={nothing} />
    <MasterRow add label="Link account" data-measure="master-add" onclick={nothing} />
    <MasterRow icon={Folder} label="billing-api" busy onclick={nothing} />
    <MasterRow add label="Link account" busy onclick={nothing} />
  </div>
</div>

<!-- The same list where the page is too narrow for it beside: a menu of its rows. -->
<div
  class="w-[260px] rounded-pop border border-line-strong surface-card p-1.5 shadow-pop frost frost-pop glass:p-1"
>
  <div class="grid gap-0.5">
    <MasterRow menu icon={Folder} label="atlas" selected data-measure="master-menu" onclick={nothing} />
    <MasterRow menu icon={Folder} label="billing-api" onclick={nothing} />
    <MasterRow menu label="Claude Work" detail="Signed out" onclick={nothing}>
      {#snippet leading()}<AccountAvatar letter="W" color={ACCOUNTS[1]} size={24} />{/snippet}
    </MasterRow>
  </div>
  <MasterRow menu add line label="Add project" data-measure="master-menu-add" onclick={nothing} />
</div>

<div class="grid max-w-[391px] surface-ground p-2" role="tree" aria-label="Files">
  <TreeRow depth={0} kind="folder" name="apps" onclick={nothing} data-measure="tree" />
  <TreeRow depth={0} kind="folder" name="crates" open status="M" onclick={nothing} />
  <TreeRow depth={1} kind="folder" name="pty" open status="A" onclick={nothing} />
  <TreeRow depth={2} kind="file" name="lib.rs" status="M" selected onclick={nothing} />
  <TreeRow depth={2} kind="file" name="resize.rs" status="A" focused onclick={nothing} />
  <TreeRow depth={2} kind="file" name="old.rs" status="D" onclick={nothing} />
  <TreeRow depth={2} kind="file" name="moved.rs" status="R" onclick={nothing} />
  <TreeRow depth={2} kind="file" name="merge.rs" status="!" onclick={nothing} />
  <TreeRow depth={1} kind="file" name="build.rs" selected onclick={nothing} />
  <TreeRow depth={1} kind="folder" name="target" ignored busy onclick={nothing} />
  <TreeRow depth={0} kind="file" name="README.md" dirty onclick={nothing} />
  <TreeRow depth={0} kind="file" name="new file" onclick={nothing}>
    {#snippet edit()}<Input size="xs" value="notes.md" aria-label="Name" class="h-6" />{/snippet}
  </TreeRow>
</div>

<!-- Words without a place to break: they are cut, or they wrap. -->
<div class="grid max-w-[363px] gap-[18px] surface-ground p-3.5">
  <CardList label={LONG} hint="tokens" data-narrow>
    <ItemRow mark="done" title={LONG} detail={LONG} value={LONG} onclick={nothing} />
    <ItemRow
      size="compact"
      mark="needsYou"
      title={LONG}
      source={LONG}
      status={{ text: LONG, tone: 'attention' }}
      chevron="right"
      onclick={nothing}
    />
    <KidList><KidRow mark="done" title={LONG} value={LONG} last onclick={nothing} /></KidList>
    <DetailRow><span class="wrap-anywhere">{LONG}</span></DetailRow>
    <FileRow status="M" name={LONG} path={LONG} added={12345} removed={12345} onclick={nothing} />
    <KeyValueRow name={LONG} value={LONG} mono />
    <BarRow name={LONG} percent={14} value="1,022.1k" />
    <LogRow time="19:40:02" kind="permission" text={LONG} />
  </CardList>
  <CardList label={LONG} density="settings" data-narrow>
    <SettingRow label={LONG} detail={LONG} value={LONG} />
    <SettingRow label={LONG}>
      <Select value="long" label="Model" items={[{ value: 'long', label: LONG }]} class="max-w-[50%]" />
    </SettingRow>
    <AddRow label={LONG} onclick={nothing} />
  </CardList>
  <!-- The chevron hangs 2 px over the label's edge. -->
  <div class="px-0.5" data-narrow>
    <CardList label={LONG} fold mark="needsYou"><KeyValueRow name={LONG} value={LONG} /></CardList>
  </div>
  <div class="grid" data-narrow>
    <NavRow icon={Plus} label={LONG} keys="Ctrl Shift G" onclick={nothing} />
    <MasterRow icon={Folder} label={LONG} detail={LONG} mark="needsYou" onclick={nothing} />
  </div>
  <div class="grid" role="tree" aria-label="Long names" data-narrow>
    <TreeRow depth={3} kind="file" name={LONG} status="M" onclick={nothing} />
  </div>
</div>
