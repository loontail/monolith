<script lang="ts">
  // DEV ONLY: what opens over the page. `acc`, `card`, `webm`, `plusf`, `cont` and `set` as drawn. Ctrl K
  // opens the search, whatever else is open.
  import {
    AccountAvatar,
    Button,
    CardList,
    ConfirmDialog,
    ContextMenu,
    Dialog,
    fullText,
    IconButton,
    Input,
    MediaViewer,
    Menu,
    NavRow,
    PickControl,
    PickList,
    Popover,
    ProgressBar,
    Select,
    SettingRow,
    Textarea,
    Window,
    type CloseReason,
  } from '$lib/components/ui';
  import {
    ArrowRight,
    Book,
    Branch,
    Copy,
    Ellipsis,
    EyeOff,
    File,
    Folder,
    FolderOpen,
    Git,
    Globe,
    Menu as List,
    Plug,
    RotateCw,
    Settings,
    Shield,
    Sliders,
    Sparkle,
    Sun,
    Terminal,
    Workflow,
  } from '$lib/components/ui/icons';
  import { ACCOUNTS, PICTURE } from './colors';
  import { LONG } from './long';
  import SetPage from './SetPage.svelte';

  let root = $state<HTMLElement>();
  let account = $state('work');
  const pick = (to: string) => (account = to);
  let zoom = $state(100);
  let wrap = $state(true);
  let ultracode = $state(true);
  let query = $state('');
  let project = $state<string | null>('atlas');
  let step = $state<'root' | 'file'>('file');
  let dialog = $state<
    | 'cont'
    | 'confirm'
    | 'names-ask'
    | 'settle'
    | 'long'
    | 'words'
    | 'set'
    | 'over'
    | 'search'
    | 'media'
    | null
  >(null);
  let last = $state('');
  const PICTURES = ['The window after the resize', 'The header', 'The empty state'].map((label, i) => ({
    key: `p${i}`,
    label,
  }));
  let shownPicture = $state(0);
  const closed = (reason: CloseReason) => {
    last = reason;
    dialog = null;
  };
  const nothing = () => undefined;

  // The model menu's effort switch: one level a model lacks, and the whole switch while a pick goes.
  type Level = 'default' | 'low' | 'medium' | 'high' | 'max';
  let model = $state('opus');
  let level = $state<Level>('medium');
  const LEVELS: { value: Level; label: string; why?: string }[] = [
    { value: 'default', label: 'Default' },
    { value: 'low', label: 'Low' },
    { value: 'medium', label: 'Medium' },
    { value: 'high', label: 'High' },
    { value: 'max', label: 'Max', why: 'Not for Haiku 5.5' },
  ];
  const levelHint = (v: Level) =>
    `${LEVELS.find((l) => l.value === v)?.label}: ${v === 'max' ? 'not for Haiku 5.5' : 'thinks as long as the level says'}`;

  const FILES = [
    ['session.rs', 'crates/runtime/src'],
    ['resize.rs', 'crates/runtime/tests'],
    ['lib.rs', 'crates/pty/src'],
    ['report.html', 'docs'],
    ['README.md', ''],
    ['Cargo.toml', ''],
  ] as const;
  let files = $derived(FILES.filter(([name]) => name.includes(query)));

  // The field stands outside, as the composer's: what is typed after a "/" asks for a command.
  const control = new PickControl({ tab: true });
  let draft = $state('');
  let field = $state<HTMLTextAreaElement | null>(null);
  let over = $state(false);
  const COMMANDS = ['compact', 'context', 'review'] as const;
  let commands = $derived(COMMANDS.filter((name) => `/${name}`.startsWith(draft)));

  function key(e: KeyboardEvent): void {
    if (!e.ctrlKey || e.key !== 'k') return;
    // The half of the theme that the page has.
    if (!root?.closest(`[data-theme="${document.documentElement.dataset.theme}"]:not(html)`)) return;
    e.preventDefault();
    dialog = 'search';
  }
  const NAV = [
    [Sliders, 'General'],
    [Sun, 'Appearance'],
    [List, 'Keyboard'],
    null,
    [Sparkle, 'AI accounts'],
    [Branch, 'Git profiles'],
    null,
    [Folder, 'Projects'],
    [Plug, 'Tools'],
    [Shield, 'Permissions'],
    null,
    [Terminal, 'Editor and terminal'],
    [Globe, 'Browser'],
    [Book, 'About'],
  ] as const;
</script>

<svelte:window onkeydown={key} />

<div class="flex flex-wrap items-center gap-2" bind:this={root}>
  <Menu.Root kind="pick">
    <Menu.Trigger>
      {#snippet child({ props })}
        <Button {...props} size="sm" chevron data-open="acc">
          {#snippet leading()}<AccountAvatar letter="W" color={ACCOUNTS[1]} size={18} />{/snippet}
          Claude Work
        </Button>
      {/snippet}
    </Menu.Trigger>
    <Menu.Content width={344} align="end">
      <Menu.Label>Account</Menu.Label>
      <Menu.Picks value={account} onchange={pick}>
        <Menu.Pick value="work" detail="Limit until 21:00" tone="attention">
          {#snippet leading()}<AccountAvatar letter="W" color={ACCOUNTS[1]} size={24} />{/snippet}
          Claude Work <span class="text-muted">Team</span>
        </Menu.Pick>
        <Menu.Pick value="personal" detail="9% left" tone="attention">
          {#snippet leading()}<AccountAvatar letter="P" color={ACCOUNTS[0]} size={24} />{/snippet}
          Claude Personal <span class="text-muted">Max</span>
        </Menu.Pick>
        <Menu.Pick value="client">
          {#snippet leading()}<AccountAvatar letter="C" color={ACCOUNTS[2]} size={24} />{/snippet}
          Claude Client <span class="text-muted">Pro</span>
        </Menu.Pick>
        <Menu.Pick value="lab" detail="Signed out" tone="error">
          {#snippet leading()}<AccountAvatar letter="L" color={ACCOUNTS[3]} size={24} />{/snippet}
          Claude Lab <span class="text-muted">Max</span>
        </Menu.Pick>
      </Menu.Picks>
      <Menu.Add onselect={nothing}>Link an AI account</Menu.Add>
    </Menu.Content>
  </Menu.Root>

  <!-- A chat's account menu: its own account as the card at the head, its own limits under it. -->
  <Menu.Root kind="action">
    <Menu.Trigger>
      {#snippet child({ props })}
        <Button {...props} size="sm" chevron pill data-open="card">
          {#snippet leading()}<AccountAvatar letter="W" color={ACCOUNTS[1]} size={20} />{/snippet}
          Claude Work <span class="font-normal text-muted">Team</span>
        </Button>
      {/snippet}
    </Menu.Trigger>
    <Menu.Content width={340} align="end" label="Account">
      <Menu.Card label="Account settings" icon={Settings} onselect={nothing}>
        {#snippet head()}
          <AccountAvatar letter="W" color={ACCOUNTS[1]} size={34} />
          <span class="grid min-w-0 flex-1">
            <span class="truncate font-semibold">Claude Work</span>
            <span class="truncate text-label text-muted">Team · sam@atlas.example.com</span>
          </span>
        {/snippet}
        <span
          class="grid grid-cols-[76px_minmax(0,1fr)_36px_72px] items-center gap-x-2.5 gap-y-[7px] text-caption tabular-nums"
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
      </Menu.Card>
      <Menu.Picks label="Other accounts">
        <Menu.Pick value="personal" tone="muted" onselect={nothing}>
          {#snippet leading()}<AccountAvatar letter="P" color={ACCOUNTS[0]} size={22} />{/snippet}
          Claude Personal <span class="text-muted">Max</span>
        </Menu.Pick>
        <Menu.Pick value="client" tone="muted" onselect={nothing}>
          {#snippet leading()}<AccountAvatar letter="C" color={ACCOUNTS[2]} size={22} />{/snippet}
          Claude Client <span class="text-muted">Pro</span>
        </Menu.Pick>
      </Menu.Picks>
      <Menu.Add onselect={nothing}>Link an AI account</Menu.Add>
    </Menu.Content>
  </Menu.Root>

  <Menu.Root kind="action">
    <Menu.Trigger>
      {#snippet child({ props })}<IconButton
          {...props}
          label="More"
          icon={Ellipsis}
          data-open="webm"
        />{/snippet}
    </Menu.Trigger>
    <Menu.Content width={250} align="end">
      <Menu.Item keys="Ctrl F" onselect={nothing}>Find in page</Menu.Item>
      <Menu.Stepper
        label="Zoom"
        value="{zoom}%"
        less="Smaller"
        more="Larger"
        onless={() => (zoom -= 10)}
        onmore={() => (zoom += 10)}
        reset={zoom === 100 ? undefined : { label: 'Reset zoom', onselect: () => (zoom = 100) }}
      />
      <Menu.Divider />
      <Menu.Item onselect={nothing}>Copy address</Menu.Item>
      <Menu.Item onselect={nothing} why="Not for a file">Open in system browser</Menu.Item>
      <Menu.Item keys="F12" onselect={nothing}>Developer tools</Menu.Item>
    </Menu.Content>
  </Menu.Root>

  <Menu.Root kind="pick">
    <Menu.Trigger>
      {#snippet child({ props })}<Button {...props} variant="ghost" size="sm" chevron data-open="effort">
          Haiku 5.5 · Medium
        </Button>{/snippet}
    </Menu.Trigger>
    <Menu.Content width={390} align="start" class="flex flex-col overflow-y-hidden">
      <Menu.Label>Model</Menu.Label>
      <div class="-mx-1.5 min-h-0 overflow-y-auto px-1.5" data-menu-scroll>
        <Menu.Picks value={model} onchange={(m) => (model = m)}>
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
      </div>
      <Menu.Divider />
      <Menu.Label>Effort</Menu.Label>
      <Menu.Segments value={level} items={LEVELS} hint={levelHint} onchange={(v) => (level = v)} />
      <Menu.Divider />
      <Menu.Label>Effort, while a pick goes</Menu.Label>
      <Menu.Segments
        value={level}
        items={LEVELS}
        hint={levelHint}
        why="One moment: the last change is being applied"
        onchange={nothing}
      />
      <!-- Ultracode's switch: on, picked where it cannot be on (a dot, it still acts), and off. -->
      <Menu.Divider />
      <Menu.Toggle
        look="switch"
        icon={Workflow}
        bind:checked={ultracode}
        detail="Plans big tasks as workflows · needs Extra high"
      >
        Ultracode
      </Menu.Toggle>
      <Menu.Toggle
        look="switch"
        icon={Workflow}
        held
        tip="Picked, but not available for this model. Click to take the pick back"
        detail="Plans big tasks as workflows · needs Extra high"
        onchange={nothing}
      >
        Ultracode
      </Menu.Toggle>
      <Menu.Toggle
        look="switch"
        icon={Workflow}
        why="Not available for this model"
        detail="Plans big tasks as workflows · needs Extra high"
      >
        Ultracode
      </Menu.Toggle>
    </Menu.Content>
  </Menu.Root>

  <Menu.Root kind="action">
    <Menu.Trigger>
      {#snippet child({ props })}<Button {...props} variant="ghost" size="sm" chevron data-open="action">
          Actions
        </Button>{/snippet}
    </Menu.Trigger>
    <Menu.Content>
      <Menu.Item icon={File} more onselect={nothing}>File</Menu.Item>
      <Menu.Item icon={Git} iconSize={18} detail="Sign in to GitLab" tone="error" onselect={nothing}>
        infra <span class="text-muted">main</span>
      </Menu.Item>
      <Menu.Item icon={Globe} busy onselect={nothing}>Browser</Menu.Item>
      <Menu.Item icon={EyeOff} disabled onselect={nothing}>Private</Menu.Item>
      <Menu.Toggle bind:checked={wrap} keys="Alt Z">Word wrap</Menu.Toggle>
      <Menu.Loading />
      <Menu.Failed text="The branches could not be read" onretry={nothing} />
      <Menu.Divider />
      <Menu.Item danger onselect={() => (dialog = 'confirm')}>Delete…</Menu.Item>
    </Menu.Content>
  </Menu.Root>

  <Popover.Root>
    <Popover.Trigger>
      {#snippet child({ props })}<Button {...props} variant="ghost" size="sm" data-open="plusf">
          + menu, File
        </Button>{/snippet}
    </Popover.Trigger>
    <Popover.Content width={step === 'root' ? 200 : 330} label="Open">
      {#if step === 'root'}
        <PickList.Root label="Open">
          <PickList.List>
            <PickList.Item
              value="file"
              label="File"
              icon={File}
              iconSize={18}
              more
              onselect={() => (step = 'file')}
            />
            <PickList.Item value="git" label="Git" icon={Git} iconSize={18} more onselect={nothing} />
            <PickList.Item value="web" label="Browser" icon={Globe} iconSize={18} onselect={nothing} />
          </PickList.List>
        </PickList.Root>
      {:else}
        <Popover.Head title="File" onback={() => (step = 'root')}>
          {#snippet right()}
            <Menu.Root kind="pick">
              <Menu.Trigger>
                {#snippet child({ props })}<Button
                    {...props}
                    variant="ghost"
                    size="sm"
                    chevron
                    class="min-w-0 shrink"
                    data-open="project"
                  >
                    <span class="truncate" use:fullText>{project}</span>
                  </Button>{/snippet}
              </Menu.Trigger>
              <Menu.Content align="end" label="Project">
                <Menu.Picks bind:value={project} label="Project">
                  <Menu.Pick value="atlas" icon={Folder}>atlas</Menu.Pick>
                  <Menu.Pick value="billing-api" icon={Folder}>billing-api</Menu.Pick>
                  <Menu.Pick value={LONG} icon={Folder}>{LONG}</Menu.Pick>
                </Menu.Picks>
              </Menu.Content>
            </Menu.Root>
          {/snippet}
        </Popover.Head>
        <PickList.Root bind:value={query} label="Find a file">
          <PickList.Field placeholder="Find a file" />
          <PickList.List max={PickList.listPx({ rows: 8, adds: 1 })}>
            {#each files as [name, folder] (name)}
              <PickList.Item
                value={name}
                label={name}
                match={query ? [[name.indexOf(query), name.indexOf(query) + query.length]] : []}
                path={folder}
                icon={File}
                onselect={nothing}
              />
            {/each}
            <PickList.Empty text="No file matches" />
            <PickList.Add label="New file" onselect={nothing} />
          </PickList.List>
        </PickList.Root>
      {/if}
    </Popover.Content>
  </Popover.Root>

  <!-- A popover's own rows: each does something, drawn as a menu's row. -->
  <Popover.Root>
    <Popover.Trigger>
      {#snippet child({ props })}<Button {...props} variant="ghost" size="sm" data-open="pact">
          Popover actions
        </Button>{/snippet}
    </Popover.Trigger>
    <Popover.Content width={260} label="session.rs">
      <Popover.Head title="session.rs" />
      <div class="grid" role="group" aria-label="Actions">
        <Popover.Action icon={Copy} label="Copy path" onclick={nothing} />
        <Popover.Action icon={FolderOpen} label="Show in Explorer" onclick={nothing} />
        <Popover.Action icon={RotateCw} label="Reload from disk" onclick={nothing} />
      </div>
    </Popover.Content>
  </Popover.Root>

  <ContextMenu.Root>
    <ContextMenu.Trigger>
      {#snippet child({ props })}
        <div
          {...props}
          class="rounded-md border border-dashed border-line-strong px-3 py-1"
          data-open="context"
        >
          Right click
        </div>
      {/snippet}
    </ContextMenu.Trigger>
    <ContextMenu.Content label="File">
      <ContextMenu.Item onselect={nothing}>Open</ContextMenu.Item>
      <ContextMenu.Item keys="F2" onselect={nothing}>Rename</ContextMenu.Item>
      <ContextMenu.Divider />
      <ContextMenu.Item keys="Del" danger onselect={nothing}>Delete</ContextMenu.Item>
    </ContextMenu.Content>
  </ContextMenu.Root>

  <Menu.Root kind="pick">
    <Menu.Trigger>
      {#snippet child({ props })}<Button {...props} variant="outline" size="sm" chevron data-open="names">
          Long names
        </Button>{/snippet}
    </Menu.Trigger>
    <Menu.Content width={230}>
      <Menu.Label>{LONG}</Menu.Label>
      <Menu.Picks bind:value={project}>
        <Menu.Pick value="long" icon={Folder} detail={LONG} mark="needsYou">{LONG}</Menu.Pick>
        <Menu.Pick value="off" icon={Folder} why="Not in {LONG}">{LONG}</Menu.Pick>
      </Menu.Picks>
      <Menu.Failed text={LONG} onretry={nothing} />
      <Menu.Add onselect={nothing}>{LONG}</Menu.Add>
    </Menu.Content>
  </Menu.Root>

  <Popover.Root>
    <Popover.Trigger>
      {#snippet child({ props })}<Button {...props} variant="outline" size="sm" data-open="info">
          Long words
        </Button>{/snippet}
    </Popover.Trigger>
    <Popover.Content width={330} pad="info" label="This page">
      <div class="grid gap-3" data-narrow>
        <span class="font-semibold">{LONG}</span>
        <span class="text-muted">Not secure: {LONG}</span>
        <Button full data-open="ask" onclick={() => (dialog = 'confirm')}>Turn off all…</Button>
      </div>
    </Popover.Content>
  </Popover.Root>

  <div class="w-[230px]">
    <Textarea
      bind:ref={field}
      bind:value={draft}
      rows={1}
      aria-label="Describe a task"
      placeholder="Describe a task"
      data-open="slash"
      oninput={() => (over = draft.startsWith('/'))}
      {@attach control.field}
    />
    <Popover.Root bind:open={over}>
      <Popover.Content label="Commands" width="anchor" side="top" initialFocus="none" anchor={field}>
        <PickList.Root label="Commands" bind:value={draft} {control}>
          <PickList.List>
            {#each commands as name (name)}
              <PickList.Item
                value={name}
                label="/{name}"
                onselect={() => {
                  draft = `/${name} `;
                  over = false;
                }}
              />
            {/each}
            <PickList.Empty />
          </PickList.List>
        </PickList.Root>
      </Popover.Content>
    </Popover.Root>
  </div>

  {#each ['cont', 'confirm', 'names-ask', 'settle', 'long', 'words', 'search', 'set', 'media'] as const as name (name)}
    <Button variant="outline" size="sm" data-open={name} onclick={() => (dialog = name)}>{name}</Button>
  {/each}
  <span class="text-label text-muted" data-last>{last}</span>
</div>

<Dialog
  open={dialog === 'cont'}
  title="Continue in Claude Personal"
  initialFocus="safe"
  onclose={closed}
  data-measure="dialog"
>
  <div
    class="flex items-center gap-[13px] rounded-md border border-line px-4 py-[13px] leading-[1.35]"
    data-measure="move"
  >
    <AccountAvatar letter="W" color={ACCOUNTS[1]} size={34} />
    <span>Claude Work<br /><span class="text-muted">Team</span></span>
    <ArrowRight size={20} class="mx-2.5 shrink-0" />
    <AccountAvatar letter="P" color={ACCOUNTS[0]} size={34} />
    <span>Claude Personal<br /><span class="text-muted">Max</span></span>
  </div>
  <ul class="grid list-disc gap-[5px] pl-[18px]">
    <li>The whole conversation is sent again.</li>
    <li class="text-attention">Work conversation moves to a personal plan and its data terms.</li>
  </ul>
  {#snippet actions()}
    <Button variant="ghost" data-safe onclick={() => closed('button')}>Cancel</Button>
    <Button variant="primary" onclick={() => closed('button')}>Continue</Button>
  {/snippet}
</Dialog>

<ConfirmDialog
  open={dialog === 'confirm'}
  title="Remove issue-tracker?"
  text="From atlas"
  confirm={{ label: 'Remove', danger: true }}
  onconfirm={() => closed('button')}
  oncancel={() => closed('esc')}
/>
<ConfirmDialog
  open={dialog === 'names-ask'}
  title="Continue in {LONG}?"
  confirm={{ label: `Continue in ${LONG}` }}
  onconfirm={() => closed('button')}
  oncancel={() => closed('esc')}
/>
<ConfirmDialog
  open={dialog === 'settle'}
  title="Run its programs?"
  confirm={{ label: 'Allow' }}
  settleMs={700}
  onconfirm={() => closed('button')}
  oncancel={() => closed('esc')}
/>
<Dialog open={dialog === 'long'} title="A form that does not fit" size="sm" onclose={closed}>
  <CardList density="settings">
    {#each Array.from({ length: 24 }, (_, i) => i) as i (i)}
      <SettingRow label="Value {i}"><Input class="w-[200px]" aria-label="Value {i}" /></SettingRow>
    {/each}
  </CardList>
  {#snippet aside()}<Button variant="ghost" onclick={() => closed('button')}>Cancel</Button>{/snippet}
  {#snippet actions()}
    <Button>Save as…</Button>
    <Button variant="primary">Save</Button>
  {/snippet}
</Dialog>
<Dialog open={dialog === 'words'} title="Delete {LONG}?" kind="alert" size="sm" onclose={closed} data-narrow>
  <p class="text-muted">It is only on this computer: {LONG}</p>
  {#snippet aside()}
    <Button variant="ghost" onclick={() => closed('button')}>Cancel and keep the old one</Button>
  {/snippet}
  {#snippet actions()}
    <Button onclick={() => closed('button')}>Open in the system browser instead</Button>
    <Button variant="danger" onclick={() => closed('button')}>Delete it on this computer</Button>
  {/snippet}
</Dialog>
<Dialog open={dialog === 'search'} title="Search" placement="top" size="xl" onclose={closed}>
  <PickList.Root bind:value={query} label="Search" class="flex-1">
    <PickList.Field placeholder="Search chats, files, commands and settings" size="bar" />
    <PickList.List max={null} inset>
      <PickList.Group label="Files" strong>
        {#each files as [name, folder] (name)}
          <PickList.Item value={name} label={name} path={folder} icon={File} onselect={nothing} />
        {/each}
      </PickList.Group>
      <PickList.Empty />
    </PickList.List>
  </PickList.Root>
</Dialog>

<MediaViewer
  open={dialog === 'media'}
  label="Images of the chat"
  items={PICTURES}
  at={shownPicture}
  src={PICTURE}
  onchange={(at) => (shownPicture = at)}
  onclose={() => closed('esc')}
>
  {#snippet thumb()}<img src={PICTURE} alt="" class="size-full object-cover" />{/snippet}
  {#snippet actions()}<IconButton size="sm" label="Copy image" icon={File} onclick={nothing} />{/snippet}
</MediaViewer>

<Window
  open={dialog === 'set' || dialog === 'over'}
  title="Settings"
  label="Settings"
  onclose={closed}
  data-measure="window"
>
  {#snippet nav()}
    <div class="grid gap-px">
      {#each NAV as entry, i (i)}
        {#if entry}
          <NavRow icon={entry[0]} iconSize={16} label={entry[1]} selected={i === 0} onclick={nothing} />
        {:else}
          <span class="h-[13px]"></span>
        {/if}
      {/each}
    </div>
  {/snippet}
  <SetPage onask={() => (dialog = 'over')} />
</Window>
<Dialog
  open={dialog === 'over'}
  title="Over the window"
  size="sm"
  onclose={(reason) => ((last = reason), (dialog = 'set'))}
>
  <Select
    value="auto"
    label="Default shell"
    items={[
      { value: 'auto', label: 'PowerShell 7' },
      { value: 'cmd', label: 'Command Prompt' },
    ]}
  />
  {#snippet actions()}<Button variant="ghost" onclick={() => (dialog = 'set')}>Cancel</Button>{/snippet}
</Dialog>
