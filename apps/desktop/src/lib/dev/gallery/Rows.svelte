<script lang="ts">
  // DEV ONLY: the rows that say what one is on, in every state, on every ground they stand on: the
  // frame as the app draws it (glowing with a saturated project's colour, the words a step stronger),
  // an island, a side well, a card in an island, the frost. Each kind of row in its column (a page to
  // go to, a chat, a branch, a tree's file, a band from side to side) and each state in its line: at
  // rest, under the pointer, pressed, chosen, chosen under the pointer, chosen with the keys' ring, off,
  // chosen and off (a branch and a tree's file are never off). The tabs stand on the frame alone, in
  // theirs. scripts/ui/design.mjs forces the
  // states (`data-force`) and checks that each is told from the next (`data-row-state`).
  import { frameGlow } from '$lib/frame';
  import { identityTone } from '@monolith/design-system/identity';
  import { Island, ItemRow, NavRow, Pressable, StateMark, TreeRow } from '@monolith/design-system';
  import { Inbox } from '@monolith/design-system/icons';
  import Tab from '$lib/components/shell/Tab.svelte';
  import type { TabRef } from '$lib/layout/strip';
  import { cn } from '@monolith/design-system/utils';

  const PRESSED = 'hover active';
  /** Each state, the pointer's or the keys' as forced. */
  const STATES = [
    { key: 'rest', label: 'Rest' },
    { key: 'hover', label: 'Hover', force: 'hover' },
    { key: 'pressed', label: 'Pressed', force: PRESSED },
    { key: 'chosen', label: 'Chosen', chosen: true },
    { key: 'chosen-hover', label: 'Chosen, hover', chosen: true, force: 'hover' },
    { key: 'chosen-keys', label: 'Chosen, keys', chosen: true, force: 'focus-visible' },
    { key: 'off', label: 'Off', off: true },
    { key: 'chosen-off', label: 'Chosen, off', chosen: true, off: true },
  ] as const;
  type State = (typeof STATES)[number];
  const KINDS = ['Page', 'Chat', 'Branch', 'File', 'Band'] as const;
  const GROUNDS = [
    { key: 'frame', name: 'On the frame' },
    { key: 'island', name: 'On an island' },
    { key: 'side', name: 'In a side well' },
    { key: 'card', name: 'On a card' },
    { key: 'frost', name: 'Inside the frost' },
  ] as const;
  /** The tab on the frame: its states, a tab that is not on screen and the one that is. */
  const TABS = [
    { key: 'rest', label: 'Rest' },
    { key: 'hover', label: 'Hover', force: 'hover' },
    { key: 'pressed', label: 'Pressed', force: PRESSED },
    { key: 'chosen', label: 'On screen', active: true },
    { key: 'chosen-hover', label: 'On screen, hover', active: true, force: 'hover' },
    { key: 'chosen-pressed', label: 'On screen, pressed', active: true, force: PRESSED },
    { key: 'chosen-keys', label: 'On screen, keys', active: true, force: 'focus-visible' },
    { key: 'dragging', label: 'Dragged', active: true, dragging: true },
  ] as const;
  const keep = () => undefined;
  const tabOf = (key: string, title: string): TabRef => ({
    id: `gallery-${key}`,
    kind: 'browser',
    title,
    projectId: null,
  });

  /** The frame glows with orchid, a saturated colour (each theme takes its own tone of it). */
  const glow = frameGlow(identityTone('orchid'));
  /**
   * What holds the frame carries the theme of its half anew: the glow is read where a theme is set,
   * so its own colour reaches the drawing only there (and the frame's own veils, set on the frame,
   * stay its own).
   */
  const themed = (node: HTMLElement): void => {
    const theme = node.parentElement?.closest('[data-theme]')?.getAttribute('data-theme');
    if (theme) node.dataset.theme = theme;
  };
</script>

<div class="grid gap-5" data-rows-sheet>
  {#each GROUNDS as ground (ground.key)}
    <section class="grid gap-2" aria-label="Rows {ground.name.toLowerCase()}" data-rows-ground={ground.key}>
      <h3 class="text-label font-semibold text-muted">{ground.name}</h3>
      {#if ground.key === 'frame'}
        <div {@attach themed} style:--project-dark={glow?.dark} style:--project-light={glow?.light}>
          <div class="grid gap-4 overflow-hidden rounded-md surface-window p-3" data-on-frame>
            {@render grid()}
            {@render tabs()}
          </div>
        </div>
      {:else if ground.key === 'frost'}
        <div class="relative overflow-hidden rounded-md surface-ground" data-frost-stage>
          <div class="absolute inset-0 grid grid-cols-2" aria-hidden="true">
            <div class="surface-paper"></div>
            <div class="bg-paper-ink"></div>
          </div>
          <div class="relative m-5 rounded-lg p-3 shadow-pop frost">{@render grid()}</div>
        </div>
      {:else}
        <div class="rounded-md surface-window p-3">
          <!-- Its wells and cards 6 px in: the island's 14 less 6 round. -->
          <Island class="p-1.5 nested-1.5">
            {#if ground.key === 'side'}
              <div class="rounded-nested surface-side p-2">{@render grid()}</div>
            {:else if ground.key === 'card'}
              <div class="rounded-nested surface-card p-2 glass-card">{@render grid()}</div>
            {:else}
              {@render grid()}
            {/if}
          </Island>
        </div>
      {/if}
    </section>
  {/each}
</div>

<!-- A state's name in its line, each kind of row in its column. -->
{#snippet grid()}
  <div class="grid grid-cols-[76px_repeat(5,minmax(0,1fr))] items-center gap-x-1.5 gap-y-1">
    <span></span>
    {#each KINDS as kind (kind)}<span class="px-2.5 text-caption text-muted">{kind}</span>{/each}
    {#each STATES as state (state.key)}
      <span class="text-caption text-muted">{state.label}</span>
      {@render rows(state)}
    {/each}
  </div>
{/snippet}

{#snippet rows(state: State)}
  {@const chosen = 'chosen' in state && state.chosen}
  {@const off = 'off' in state && state.off}
  {@const force = 'force' in state ? state.force : undefined}
  <NavRow
    icon={Inbox}
    label="Inbox"
    selected={chosen}
    why={off ? 'Not now' : undefined}
    onclick={keep}
    data-force={force}
    data-row-kind="page"
    data-row-state={state.key}
  />
  <Pressable
    inset
    aria-current={chosen ? 'page' : undefined}
    disabled={off}
    class={cn(
      'flex h-[30px] w-full min-w-0 items-center gap-2 rounded-sm pr-2 pl-2.5 text-left row-press',
      chosen ? 'row-chosen text-fg' : 'text-fg over:bg-hover',
    )}
    onclick={keep}
    data-force={force}
    data-row-kind="chat"
    data-row-state={state.key}
  >
    <span class="min-w-0 flex-1 truncate">Clamp</span>
    <StateMark state="needsYou" />
  </Pressable>
  {#if off}
    <!-- A branch and a tree's file are never off. -->
    <span></span>
    <span></span>
  {:else}
    <div
      tabindex="-1"
      class={cn(
        'flex min-h-7 min-w-0 items-center gap-2 rounded-sm pr-2 pl-2.5 text-row select-none focus-inset row-press',
        chosen ? 'row-chosen text-fg' : 'text-fg over:bg-hover',
      )}
      data-force={force}
      data-row-kind="branch"
      data-row-state={state.key}
    >
      <span class="min-w-0 flex-1 truncate">main</span>
    </div>
    <TreeRow
      depth={0}
      kind="file"
      name="a.rs"
      selected={chosen}
      onclick={keep}
      data-force={force}
      data-row-kind="file"
      data-row-state={state.key}
    />
  {/if}
  <ItemRow
    size="compact"
    title="lib.rs"
    selected={chosen}
    disabled={off}
    onclick={keep}
    data-force={force}
    data-row-kind="band"
    data-row-state={state.key}
  />
{/snippet}

<!-- The tabs on the frame: one not on screen, the one that is, one dragged. -->
{#snippet tabs()}
  <div class="flex flex-wrap items-center gap-x-2 gap-y-1.5" role="tablist" aria-label="Tabs">
    {#each TABS as state (state.key)}
      <span
        class="contents"
        data-force={'force' in state ? state.force : undefined}
        data-force-on={'force' in state ? '[role="tab"]' : undefined}
        data-row-kind="tab"
        data-row-state={state.key}
      >
        <Tab
          tab={tabOf(state.key, state.label)}
          active={'active' in state && state.active}
          stop={false}
          dragging={'dragging' in state && state.dragging}
        />
      </span>
    {/each}
  </div>
{/snippet}
