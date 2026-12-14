<script lang="ts">
  // DEV ONLY: the glass in its three places, every element in every state: on the frame (its drawing,
  // glowing with a project's colour, the words a step stronger), on an island (opaque), and inside
  // the light frost over a strip that holds lines of text, a page of paper, black and the lines'
  // colours (what a menu may stand over). Every state where a look went wrong once is forced here:
  // a chip that is on under the pointer, a chosen radio or segment that is off, what is latched under
  // the pointer or off, what is pressed. The composer at rest, focused and with a file dragged over
  // it, and the dock over it (a goal, a queue of two). Then the overlays themselves as they are
  // drawn, standing still: a menu, a popover, a tooltip, a toast, a dialog over its scrim, the
  // command bar, the floating plates.
  // `data-force` puts a control into the state of the pointer or the keys (scripts/ui/design.mjs);
  // the gallery's focus is always the keys', so a field focused here shows the keys' ring.
  import { frameGlow } from '$lib/frame';
  import { identityTone } from '@monolith/design-system/identity';
  import {
    Button,
    CardList,
    Checkbox,
    ChipButton,
    Chips,
    ChipToggle,
    CountBadge,
    IconButton,
    Input,
    Island,
    NoticeCard,
    Plate,
    ProgressBar,
    RadioGroup,
    RefPill,
    SearchField,
    Segmented,
    Select,
    Slider,
    Switch,
    Tag,
    Textarea,
  } from '@monolith/design-system';
  import type { DraftAttachment } from '$lib/chat/composer';
  import PromptBox from '$lib/components/composer/PromptBox.svelte';
  import DialogFoot from '@monolith/design-system/DialogFoot.svelte';
  import SwitchMark from '@monolith/design-system/SwitchMark.svelte';
  import { menuLabel, menuLine, menuPanel, menuRow } from '@monolith/design-system/menu/look';
  import { cn } from '@monolith/design-system/utils';
  import {
    ArrowUp,
    Branch,
    ChevronDown,
    CircleAlert,
    Clock,
    Copy,
    File,
    GitCommitHorizontal,
    List,
    ListTree,
    Paperclip,
    Pen,
    Plus,
    Search,
    SplitView,
    Stop,
    Target,
    Trash2,
    X,
  } from '@monolith/design-system/icons';
  import Row from './Row.svelte';

  const PRESSED = 'hover active';
  const CONTEXTS = [
    { key: 'frame', name: 'On the frame' },
    { key: 'island', name: 'On an island' },
    { key: 'frost', name: 'Inside the frost' },
  ] as const;
  const LANES = Array.from({ length: 10 }, (_, i) => `var(--lane-${i})`);
  const SCOPES = [
    { value: 'all', label: 'All' },
    { value: 'mine', label: 'Mine' },
    { value: 'off', label: 'Off', disabled: true },
  ];
  const keep = () => undefined;
  /** The states of a segment, forced on the second one. */
  const SEGMENT_STATES = [
    { force: 'hover', label: 'Hover' },
    { force: PRESSED, label: 'Pressed' },
    { force: 'focus-visible', label: 'Focus' },
  ];
  /** What the queue over the composer holds. */
  const QUEUED = ['Then run the runtime tests again', 'And update the changelog'];
  /** A picture and a document in the composer's draft. */
  const FILES: DraftAttachment[] = [
    {
      id: 'picture',
      name: 'resize.png',
      mediaType: 'image/png',
      size: 69,
      dataBase64: '',
      url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOo6pkHAAMoAaUwUgl/AAAAAElFTkSuQmCC',
    },
    { id: 'notes', name: 'notes.md', mediaType: 'text/markdown', size: 1200, dataBase64: '', url: '' },
  ];

  /** A file held over the composer, standing still: what a drag of one from the desktop does. */
  function dragged(node: HTMLElement): void {
    const files = new DataTransfer();
    files.items.add(new globalThis.File(['notes'], 'notes.md', { type: 'text/markdown' }));
    node
      .querySelector('textarea')
      ?.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: files }));
  }

  /** The frame glows with steel (each theme takes its own tone of it). */
  const glow = frameGlow(identityTone('steel'));
</script>

<div class="grid gap-5" data-glass-sheet>
  {#each CONTEXTS as context (context.key)}
    <section class="grid gap-2" aria-label={context.name} data-glass-context={context.key}>
      <h3 class="text-label font-semibold text-muted">{context.name}</h3>
      {#if context.key === 'frame'}
        <div
          class="grid gap-3 overflow-hidden rounded-md surface-window p-4"
          data-on-frame
          style:--project-dark={glow?.dark}
          style:--project-light={glow?.light}
        >
          {@render sheet()}
        </div>
      {:else if context.key === 'island'}
        <div class="rounded-md surface-window p-3">
          <!-- The island holds what it is given in a column of its own: the rows' grid is inside it. -->
          <Island class="p-4"><div class="grid gap-3">{@render sheet()}</div></Island>
        </div>
      {:else}
        <div class="relative overflow-hidden rounded-md surface-ground" data-frost-stage>
          {@render backdrop()}
          <div class="relative m-6 mb-20 grid gap-3 rounded-lg p-4 shadow-pop frost" data-frost-probe>
            {@render sheet()}
          </div>
          <!-- Samples of the frost over a page of paper and over black, far enough from all else that
               its blur takes nothing else in: scripts/ui/design.mjs reads them from the screen. -->
          <span class="absolute bottom-6 left-[40%] h-4 w-12 rounded-xs frost" data-frost-sample="paper"
          ></span>
          <span
            class="absolute bottom-6 left-[52%] h-4 w-12 rounded-xs frost-plate"
            data-frost-sample="paper, plate"
          ></span>
          <span class="absolute right-[18%] bottom-6 h-4 w-12 rounded-xs frost" data-frost-sample="black"
          ></span>
          <span
            class="absolute right-[4%] bottom-6 h-4 w-12 rounded-xs frost-plate"
            data-frost-sample="black, plate"
          ></span>
        </div>
      {/if}
    </section>
  {/each}

  <section class="grid gap-2" aria-label="Overlays as drawn" data-glass-context="overlays">
    <h3 class="text-label font-semibold text-muted">Overlays as drawn, over the strip</h3>
    <!-- Pictures of what opens, not what opens: out of the accessibility tree and the focus, and
         without the roles of a menu, a tooltip or a dialog, so nothing that looks for an open one
         (scripts/ui/design.mjs, layers.mjs) finds these. -->
    <div class="relative overflow-hidden rounded-md surface-ground" data-frost-stage aria-hidden="true" inert>
      {@render backdrop()}
      <div class="relative flex flex-wrap items-start gap-4 p-5 pb-20">
        {@render overlays()}
      </div>
      <!-- Samples of a menu's plate over paper and over black, as the frost's above. -->
      <span
        class="absolute bottom-6 left-[40%] h-4 w-12 rounded-xs frost frost-pop"
        data-frost-sample="paper, menu"
      ></span>
      <span
        class="absolute right-[18%] bottom-6 h-4 w-12 rounded-xs frost frost-pop"
        data-frost-sample="black, menu"
      ></span>
    </div>
  </section>
</div>

<!-- What a menu stands over: words, a page of paper, black, the lines' colours. -->
{#snippet backdrop()}
  <div class="absolute inset-0 grid grid-cols-[1fr_1fr_1fr] gap-0" aria-hidden="true">
    <div class="grid content-start gap-1 p-3 text-caption text-muted">
      {#each Array.from({ length: 40 }, (_, i) => i) as line (line)}
        <span>fn resize_callers_of_the_terminal(rows: u16) -> Result&lt;()&gt; {line}</span>
      {/each}
    </div>
    <div class="surface-paper p-3 text-caption" data-backdrop="paper">
      A page of paper under the frost: a PDF, an SVG, a picture of Fog.
    </div>
    <div class="grid grid-rows-[auto_1fr]">
      <div class="flex h-16">
        {#each LANES as lane (lane)}<span class="flex-1" style:background-color={lane}></span>{/each}
      </div>
      <div class="bg-paper-ink" data-backdrop="black"></div>
    </div>
  </div>
{/snippet}

<!-- Every element in every state, as it stands wherever it is put. -->
{#snippet sheet()}
  <Row name="primary">
    <Button variant="primary">Rest</Button>
    <Button variant="primary" data-force="hover">Hover</Button>
    <Button variant="primary" data-force={PRESSED}>Pressed</Button>
    <Button variant="primary" data-force="focus-visible">Focus</Button>
    <Button variant="primary" disabled>Off</Button>
    <Button variant="primary" why="Nothing staged">Why</Button>
    <Button variant="primary" busy>Busy</Button>
  </Row>
  <Row name="secondary">
    <Button>Rest</Button>
    <Button data-force="hover">Hover</Button>
    <Button data-force={PRESSED}>Pressed</Button>
    <Button data-force="focus-visible">Focus</Button>
    <Button aria-expanded="true">Open</Button>
    <Button pressed>Latched</Button>
    <Button pressed data-force="hover">Latched, hover</Button>
    <Button pressed data-force={PRESSED}>Latched, pressed</Button>
    <Button pressed disabled>Latched, off</Button>
    <Button disabled>Off</Button>
    <Button variant="outline" icon={Plus} chevron>Outline</Button>
  </Row>
  <Row name="ghost">
    <Button variant="ghost">Rest</Button>
    <Button variant="ghost" data-force="hover">Hover</Button>
    <Button variant="ghost" data-force={PRESSED}>Pressed</Button>
    <Button variant="ghost" data-force="focus-visible">Focus</Button>
    <Button variant="ghost" aria-expanded="true">Open</Button>
    <Button variant="ghost" pressed>Latched</Button>
    <Button variant="ghost" pressed data-force="hover">Latched, hover</Button>
    <Button variant="ghost" pressed disabled>Latched, off</Button>
    <Button variant="ghost" disabled>Off</Button>
  </Row>
  <Row name="danger">
    <Button variant="danger">Delete</Button>
    <Button variant="danger" data-force="hover">Hover</Button>
    <Button variant="danger" data-force={PRESSED}>Pressed</Button>
    <Button variant="softDanger">Discard</Button>
    <Button variant="softDanger" data-force="hover">Hover</Button>
    <Button variant="softDanger" data-force={PRESSED}>Pressed</Button>
    <Button variant="ghostDanger" data-force="hover">Stop</Button>
    <Button variant="ok" disabled>Committed</Button>
  </Row>
  <Row name="icons">
    <IconButton label="Copy" icon={Copy} />
    <IconButton label="Copy" icon={Copy} data-force="hover" />
    <IconButton label="Copy" icon={Copy} data-force={PRESSED} />
    <IconButton label="Beside the chat" icon={SplitView} active />
    <IconButton label="Beside the chat" icon={SplitView} active data-force="hover" />
    <IconButton label="Beside the chat" icon={SplitView} active disabled />
    <IconButton label="Tree" icon={ListTree} variant="toggle" active />
    <IconButton label="Tree" icon={ListTree} variant="toggle" active data-force="hover" />
    <IconButton label="Copy" icon={Copy} data-force="focus-visible" />
    <IconButton label="Copy" icon={Copy} disabled />
    <IconButton label="Branch" icon={Branch} variant="outline" />
    <IconButton label="Branch" icon={Branch} variant="outline" data-force="hover" />
    <IconButton label="Drop" icon={Trash2} variant="danger" data-force="hover" />
    <IconButton label="Send" icon={ArrowUp} variant="primary" />
    <IconButton label="Send" icon={ArrowUp} variant="primary" data-force="hover" />
    <IconButton label="Stop" icon={Stop} variant="primary" disabled />
  </Row>
  <Row name="plates">
    <Plate chevron detail="Extra high">Opus 5.5</Plate>
    <Plate chevron data-force="hover">Ask first</Plate>
    <Plate chevron data-force={PRESSED}>Pressed</Plate>
    <Plate chevron aria-expanded="true">Open</Plate>
    <IconButton label="Attach" icon={Paperclip} />
  </Row>
  <Row name="field">
    <Input value="Claude Side" aria-label="Name" class="w-[132px]" />
    <Input value="" placeholder="gitlab.com" aria-label="Host" class="w-[120px]" />
    <Input value="Focused" aria-label="Focused" class="w-[110px]" data-force="focus" />
    <Input value="not an address" invalid aria-label="Address" class="w-[132px]" />
    <Input value="invalid, focused" invalid aria-label="Address" class="w-[132px]" data-force="focus" />
    <Input value="Off" disabled aria-label="Off" class="w-[80px]" />
    <Input size="xs" value="notes.md" aria-label="Name" class="w-[96px]" />
  </Row>
  <Row name="select, search">
    <Select
      label="Pull"
      value="rebase"
      items={[
        { value: 'merge', label: 'Merge' },
        { value: 'rebase', label: 'Rebase' },
      ]}
      onchange={keep}
    />
    <Button variant="select" chevron data-force="hover">Hover</Button>
    <Button variant="select" chevron aria-expanded="true">Open</Button>
    <Button variant="select" chevron data-force="focus-visible">Focus</Button>
    <Button variant="select" chevron disabled>Off</Button>
    <SearchField class="w-[150px]" placeholder="Filter" value="resize" />
  </Row>
  <Row name="text">
    <Textarea value="A message of a few lines." aria-label="Message" rows={2} class="w-[200px]" />
    <Textarea value="Focused" aria-label="Message" rows={2} class="w-[150px]" data-force="focus" />
  </Row>
  <Row name="switch">
    <Switch label="On" checked onchange={keep} />
    <Switch label="Off" checked={false} onchange={keep} />
    <Switch label="On, hover" checked onchange={keep} data-force="hover" />
    <Switch label="Off, hover" checked={false} onchange={keep} data-force="hover" />
    <Switch label="Off, pressed" checked={false} onchange={keep} data-force={PRESSED} />
    <Switch label="Focus" checked={false} onchange={keep} data-force="focus-visible" />
    <Switch label="Disabled" checked disabled />
    <Switch label="Disabled, off" checked={false} disabled />
    <span class="flex gap-2" aria-hidden="true">
      <SwitchMark on /><SwitchMark on={false} /><SwitchMark on={false} held />
    </span>
  </Row>
  <Row name="boxes">
    <Checkbox checked={false} onchange={keep}>Off</Checkbox>
    <Checkbox checked onchange={keep}>On</Checkbox>
    <Checkbox checked="mixed" onchange={keep}>Mixed</Checkbox>
    <Checkbox checked={false} onchange={keep} data-force="hover">Hover</Checkbox>
    <Checkbox checked onchange={keep} data-force="hover">On, hover</Checkbox>
    <Checkbox checked={false} disabled>Off</Checkbox>
    <Checkbox checked disabled>On, off</Checkbox>
  </Row>
  <Row name="radios">
    <RadioGroup
      label="Sign in with"
      value="session"
      onchange={keep}
      class="min-w-[160px]"
      items={[
        { value: 'token', label: 'Token' },
        { value: 'session', label: 'Session' },
        { value: 'basic', label: 'Password', disabled: true },
      ]}
    />
    <RadioGroup
      label="Chosen, off"
      value="token"
      disabled
      class="min-w-[120px]"
      items={[
        { value: 'token', label: 'Chosen, off' },
        { value: 'session', label: 'Off' },
      ]}
    />
  </Row>
  <Row name="segments">
    <Segmented
      label="Pull"
      value="rebase"
      onchange={keep}
      items={[
        { value: 'merge', label: 'Merge' },
        { value: 'rebase', label: 'Rebase' },
        { value: 'ff', label: 'Fast-forward' },
      ]}
    />
    <Segmented
      label="View"
      value="list"
      icons
      onchange={keep}
      items={[
        { value: 'list', label: 'List', icon: List },
        { value: 'tree', label: 'Tree', icon: ListTree },
      ]}
    />
    <Segmented
      label="Diff"
      value="unified"
      size="sm"
      onchange={keep}
      items={[
        { value: 'unified', label: 'Unified' },
        { value: 'split', label: 'Split' },
      ]}
    />
    <Segmented
      label="Off"
      value="a"
      disabled
      onchange={keep}
      items={[
        { value: 'a', label: 'One' },
        { value: 'b', label: 'Two' },
      ]}
    />
    {#each SEGMENT_STATES as state (state.label)}
      <Segmented
        label="States"
        value="on"
        onchange={keep}
        items={[
          { value: 'on', label: 'On' },
          { value: 'state', label: state.label },
        ]}
        data-force={state.force}
        data-force-on="[role='radio']:nth-child(2)"
      />
    {/each}
  </Row>
  <Row name="chips">
    <Chips label="Scope" value="all" onchange={keep} items={SCOPES} />
    <Chips
      label="Scope, hover"
      value="all"
      onchange={keep}
      items={SCOPES}
      data-force="hover"
      data-force-on="button:nth-child(1)"
    />
    <ChipToggle label="Replace" pressed onchange={keep} />
    <ChipToggle label="Hover" pressed={false} onchange={keep} data-force="hover" />
    <ChipToggle label="On, hover" pressed onchange={keep} data-force="hover" />
    <ChipToggle label="Context" pressed={false} onchange={keep} data-force={PRESSED} />
    <ChipToggle label="On, pressed" pressed onchange={keep} data-force={PRESSED} />
    <ChipButton label="Blame" trailing={ChevronDown} aria-expanded="true" />
    <ChipButton label="Blame" trailing={ChevronDown} aria-expanded="true" data-force="hover" />
  </Row>
  <Row name="marks">
    <Tag text="runs a program" />
    <Tag text="needs you" tone="attention" />
    <Tag text="failed" tone="error" />
    <RefPill kind="head" name="main" current places={{ local: true, remote: true }} />
    <RefPill kind="local" name="task/resize" />
    <RefPill kind="remote" name="origin/next" />
    <RefPill kind="tag" name="v0.9" />
    <CountBadge value={3} label="3 chats need you" />
  </Row>
  <Row name="meters">
    <ProgressBar value={42} label="Used" />
    <ProgressBar value={88} label="Used" />
    <Slider value={40} min={0} max={100} label="Zoom" onchange={keep} />
    <Slider value={70} min={0} max={100} label="Zoom" disabled onchange={keep} />
  </Row>
  <Row name="composer">
    <span class="grid w-full gap-3">
      {@render composer('A message of one line.')}
      <span class="grid" data-force="focus" data-force-on="textarea">{@render composer('Focused')}</span>
      <!-- A drag in progress, standing still: not to be focused or pressed meanwhile. -->
      <span class="grid" inert {@attach dragged}>{@render composer('A file over it')}</span>
    </span>
  </Row>
  <Row name="dock">
    <!-- The dock over a chat's transcript: its goal, its queue, the composer, each its own plate. -->
    <div class="grid w-full grid-cols-[minmax(0,1fr)] gap-2" data-dock>
      <CardList aria-label="Goal" data-dock-plate>
        <div class="flex h-9 items-center gap-3 pr-1 pl-[13px]">
          <Target size={16} class="shrink-0 text-muted" />
          <span class="min-w-0 flex-1 truncate">Every test of the runtime passes</span>
          <IconButton size="sm" label="Clear the goal" icon={X} />
        </div>
      </CardList>
      <CardList aria-label="Queue" data-dock-plate>
        <div class="max-h-[147px] overflow-y-auto [&>*+*]:border-t glass:[&>*+*]:border-rim" data-queue>
          {#each QUEUED as text (text)}
            <div
              class="flex h-9 items-center gap-3 pr-1 pl-[13px] glass:mx-px glass:pr-[3px] glass:pl-3"
              data-queue-row
            >
              <Clock size={16} class="shrink-0 text-faint" />
              <span class="-ml-0.5 shrink-0 text-caption text-faint">Queued</span>
              <span class="min-w-0 flex-1 truncate">{text}</span>
              <span class="flex shrink-0 items-center">
                <IconButton label="Edit" icon={Pen} size="sm" />
                <IconButton label="Send now" icon={ArrowUp} size="sm" />
                <IconButton label="Remove" icon={X} size="sm" />
              </span>
            </div>
          {/each}
        </div>
      </CardList>
      {@render composer('', FILES)}
    </div>
  </Row>
{/snippet}

<!-- The composer as a chat has it: its plates, Send. -->
{#snippet composer(text: string, files: DraftAttachment[] = [])}
  <PromptBox
    value={text}
    {files}
    placeholder="Reply…"
    label="Message to the chat"
    onInput={keep}
    onAttach={keep}
    onRemoveFile={keep}
    onProblem={keep}
    onSend={keep}
  >
    {#snippet chips()}
      <Plate chevron detail="Medium">Opus 5.5</Plate>
      <Plate chevron>Ask first</Plate>
    {/snippet}
    {#snippet end()}
      <IconButton variant="primary" size="lg" corner="nested" icon={ArrowUp} label="Send" />
    {/snippet}
  </PromptBox>
{/snippet}

<!-- The overlays as they open, standing still where the gallery puts them. -->
{#snippet overlays()}
  <!-- A menu: a label, picks, a lit row, a toggle, a line from ring to ring, a danger row lit. -->
  <div class={menuPanel} data-glass-part="menu">
    <div class={menuLabel}>Commit and push as</div>
    <div class={menuRow()} data-glass-row>
      <GitCommitHorizontal size={16} class="shrink-0" />Commit
    </div>
    <div class={menuRow()} data-glass-row data-highlighted data-force="hover">
      <ArrowUp size={16} class="shrink-0" />Commit and push
    </div>
    <div class={menuRow()} data-glass-row data-disabled>
      <File size={16} class="shrink-0" />Amend (nothing to amend)
    </div>
    <div class={menuRow()} data-glass-row>
      <span class="flex-1">Wrap lines</span><SwitchMark on />
    </div>
    <div class={menuLine}></div>
    <div class={menuRow({ danger: true })} data-glass-row data-highlighted data-force="hover">
      <Trash2 size={16} class="shrink-0" />Delete branch
    </div>
  </div>

  <!-- A popover: its head, a field, rows. -->
  <div class={[menuPanel, 'w-[260px]']} data-glass-part="popover">
    <div class="mb-1 flex h-8 items-center px-0.5 glass:px-0">
      <span class="px-2 font-semibold">Open a folder</span>
    </div>
    <SearchField size="pop" placeholder="Find a folder" value="" />
    <div class="mt-1 grid">
      <div class={menuRow()} data-glass-row>atlas</div>
      <div class={menuRow()} data-glass-row data-highlighted data-force="hover">billing-api</div>
    </div>
  </div>

  <div class="grid content-start gap-4">
    <!-- A tooltip. -->
    <div
      class="inline-flex w-max items-center gap-2 rounded-md border border-line-strong surface-card px-2 py-1 text-caption leading-4 text-fg shadow-float frost"
      data-glass-part="tooltip"
    >
      <span>Copy the hash</span><span class="text-faint">Ctrl C</span>
    </div>
    <!-- A toast. -->
    <NoticeCard icon={CircleAlert} tone="error" class="w-[300px]" onclose={keep}>
      Could not push: the remote refused it.
    </NoticeCard>
    <!-- A floating plate (Git's tools, a find bar). -->
    <div
      class="flex h-[34px] w-max items-center gap-0.5 rounded-pop border border-line-strong surface-card p-0.5 shadow-float frost-plate"
      data-glass-part="tools"
    >
      <IconButton label="Fetch" icon={ArrowUp} />
      <IconButton label="Branch" icon={Branch} data-force="hover" />
      <IconButton label="Search" icon={Search} />
    </div>
  </div>

  <!-- A dialog with its foot over its scrim, which dims what it stands over: Cancel, and
       the answer that loses something. -->
  <div class="relative isolate grid bg-scrim p-5 scrim-glass" data-glass-part="scrim">
    <div
      class="relative flex w-[380px] flex-col gap-section rounded-lg border border-line surface-card px-dialog pt-dialog-top pb-dialog text-fg shadow-window frost"
      data-glass-part="dialog"
    >
      <div class="grid gap-[3px] pr-6">
        <span class="text-title">Delete task/resize?</span>
        <span class="text-row text-muted">Its commits that are on no other branch are lost.</span>
      </div>
      <Input value="task/resize" aria-label="Type its name" />
      <DialogFoot>
        <Button>Cancel</Button>
        <Button variant="softDanger">Delete</Button>
      </DialogFoot>
    </div>
  </div>

  <!-- The command bar: a field over a line from ring to ring, rows 10 round 6 px in, 36 high, their
       words 12 px in as the group's label's (what Dialog's top placement gives its rows). -->
  <div
    class="flex w-[420px] flex-col overflow-hidden rounded-float border border-line surface-card text-fg shadow-window frost"
    data-glass-part="command"
  >
    <SearchField size="bar" placeholder="Search chats, files and commands" value="" />
    <div
      class="grid px-1.5 pb-1.5 [&_[data-glass-row]]:min-h-9 [&_[data-glass-row]]:rounded-pop [&_[data-glass-row]]:px-3"
    >
      <div class={cn('flex items-center gap-2', menuLabel, 'px-3')}>Suggested</div>
      <div class={menuRow()} data-glass-row>
        <Plus size={16} class="shrink-0 text-muted" /><span class="flex-1">New chat</span><span
          class="text-caption text-muted"
        >
          Ctrl N
        </span>
      </div>
      <div class={menuRow()} data-glass-row data-highlighted data-force="hover">
        <File size={16} class="shrink-0 text-muted" /><span class="flex-1">Go to file</span><span
          class="text-caption text-muted"
        >
          Ctrl P
        </span>
      </div>
    </div>
  </div>
{/snippet}
