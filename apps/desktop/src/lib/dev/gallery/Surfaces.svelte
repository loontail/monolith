<script lang="ts">
  // DEV ONLY: the window's frame and the row of islands set into it, as the app draws them. The
  // frame's row and side column stand on one tone with no line; a row chosen on it is a piece of an
  // island. Two islands, 8 px of the frame between them and no line: each owns its head, the left one
  // closed by its line as it is while its list is scrolled (`data-scrolled`, which `scrollEdge` sets),
  // the right one plain at rest. Cards on an island, a link: the text's tone, underlined.
  import { ISLAND_GAP } from '$lib/layout/island.svelte';
  import {
    Bar,
    Button,
    CardList,
    IconButton,
    Island,
    ItemRow,
    NavRow,
    PanelButton,
  } from '$lib/components/ui';
  import {
    Inbox,
    PanelAgents,
    PanelChanges,
    PanelContext,
    PanelFiles,
    Search,
    SideBar,
    SquarePen,
  } from '$lib/components/ui/icons';

  const nothing = () => undefined;
  const CHATS = [
    'Fix flaky migration',
    'Map the session runtime',
    'Clamp terminal resize',
    'Sketch the usage pane',
  ];
</script>

<div class="flex h-[420px] min-w-0 flex-col overflow-hidden rounded-md surface-frame">
  <div class="flex h-11 shrink-0 items-center gap-1 pr-2 pl-2" data-measure="frame-row">
    <IconButton label="Hide the side bar" icon={SideBar} />
    <span class="flex-1"></span>
    <span class="flex gap-0.5">
      <PanelButton label="Agents" icon={PanelAgents} on={false} onclick={nothing} />
      <PanelButton label="Changes" icon={PanelChanges} on onclick={nothing} />
      <PanelButton label="Files" icon={PanelFiles} on={false} onclick={nothing} />
      <PanelButton label="Context" icon={PanelContext} on={false} onclick={nothing} />
    </span>
  </div>
  <div class="flex min-h-0 flex-1">
    <nav class="grid w-[168px] shrink-0 content-start gap-px px-2" aria-label="Frame">
      <NavRow icon={SquarePen} label="New chat" onclick={nothing} />
      <NavRow icon={Search} label="Search" onclick={nothing} />
      <NavRow icon={Inbox} label="Inbox" count={2} onclick={nothing} />
      {#each CHATS as chat, i (chat)}
        <NavRow label={chat} selected={i === 2} onclick={nothing} />
      {/each}
    </nav>
    <div class="mr-2 mb-2 flex min-w-0 flex-1" style:gap="{ISLAND_GAP}px">
      <Island class="flex-1" data-pane data-scrolled data-measure="island">
        <Bar inset="panel" title="Scrolled under its head" />
        <div class="min-h-0 flex-1 px-4 pt-1">
          <p class="text-muted">
            What scrolled up under the head ends on its line, from one edge of the island to the other; at the
            top of the list the line goes.
          </p>
          <Button variant="link">A link, underlined</Button>
        </div>
      </Island>
      <Island class="w-[240px] shrink-0" data-pane>
        <Bar inset="panel" title="Changes" ends>
          <span class="flex-1"></span>
          <Button size="sm">Push</Button>
        </Bar>
        <div class="grid content-start gap-3 px-3.5">
          <CardList label="Not staged">
            <ItemRow size="compact" file={{ name: 'session.rs' }} title="session.rs" onclick={nothing} />
            <ItemRow
              size="compact"
              file={{ name: 'README.md' }}
              title="README.md"
              selected
              onclick={nothing}
            />
          </CardList>
        </div>
      </Island>
    </div>
  </div>
</div>
