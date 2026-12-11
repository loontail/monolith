<script lang="ts" module>
  import type { Snippet } from 'svelte';
  import type { IconComponent } from '@monolith/design-system';

  /** How a thing looks in the list. */
  export interface MasterItem {
    label: string;
    detail?: string;
    icon?: IconComponent;
    tone?: 'fg' | 'muted' | 'faint' | 'error';
  }

  /** The width of the page from which the list stands beside it, px. */
  const WIDE = 700;
  /** What the list leaves the thing chosen in it at least, px. */
  const DETAIL = 440;
</script>

<script lang="ts" generics="T extends { readonly id: string }">
  // A page that is a list and the thing chosen in it (AI accounts, Git
  // profiles, Projects). The list is a vertical list of tabs: Up, Down, Home and End choose at once,
  // Enter and Right go into the page, F2 renames. Where the window is too narrow for both, the list is
  // one row over the page that opens it, as a menu of its rows. With `ready`, another thing chosen
  // leaves the page that shows, out of reach and a line along its top past a moment, until the
  // chosen one's page has what it shows (`read` asks for it); the first page shows at once.
  import { untrack } from 'svelte';
  import {
    CardList,
    Held,
    islandRoom,
    IslandSide,
    LoadingState,
    MasterRow,
    Menu,
    Popover,
    Steady,
  } from '@monolith/design-system';
  import { ChevronDown } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { paneSide } from '../shell/PaneEdge.svelte';
  import RowState from './RowState.svelte';
  import SettingsPage from './SettingsPage.svelte';

  let {
    label,
    items,
    selected,
    onselect,
    onrename,
    add,
    item,
    mark,
    detail,
    empty,
    loading = false,
    failed = null,
    onretry,
    ready,
    read,
  }: {
    /** What the list is called. */
    label: string;
    items: readonly T[];
    selected: string | null;
    onselect: (id: string) => void;
    /** F2 on a row. */
    onrename?: (id: string) => void;
    /** The last row, which adds one; none where no more can be added. */
    add: { label: string; run: () => void; busy?: boolean; hidden?: boolean };
    item: (of: T) => MasterItem;
    /** Its picture in the list, where an icon is not enough, this many px: 24 in the narrow list. */
    mark?: Snippet<[T, 24 | 28]>;
    detail: Snippet<[T]>;
    /** In place of the detail while there is nothing. */
    empty: Snippet;
    loading?: boolean;
    /** Why the list could not be read. */
    failed?: string | null;
    onretry?: () => void;
    /** The thing's page has what it shows: until then the page before stays. Absent: at once. */
    ready?: (of: T) => boolean;
    /** Asks for what the page of a thing chosen while another shows waits for. */
    read?: (of: T) => void;
  } = $props();

  const t = i18n.t;
  const id = $props.id();

  let width = $state(0);
  // Beside the page the list is an island of its own in the window's (Window): the room is that
  // island's whole, not what the list leaves the page.
  const room = islandRoom();
  let across = $derived(room ? room.width : width);
  // Before it is measured the list stands beside the page.
  let narrow = $derived(across > 0 && across < WIDE);
  let open = $state(false);
  let list = $state<HTMLElement>();
  let page = $state<HTMLElement>();
  /** The list as one row, narrow: its border. */
  let current = $state<HTMLElement>();
  let currentWidth = $state(0);
  let chosen = $derived(items.find((i) => i.id === selected) ?? items[0]);
  /** The last thing whose page was ready, by its id. */
  const lastReady = new Held(() => {
    const now = chosen;
    return now && (!ready || ready(now)) ? { id: now.id } : null;
  });
  /** Whose page shows: the chosen thing's once it is ready, else the one before, if it is still listed. */
  let shown = $derived.by(() => {
    const before = lastReady.value?.id;
    if (before === undefined || before === chosen?.id) return chosen;
    return items.find((i) => i.id === before) ?? chosen;
  });
  /** The page of another thing than the chosen one shows while the chosen one's is read. */
  let switching = $derived(shown !== undefined && chosen !== undefined && shown.id !== chosen.id);
  /** The chosen thing, while its page is waited for. */
  let waiting = $derived(switching ? chosen?.id : undefined);
  $effect(() => {
    const asked = waiting;
    if (asked === undefined) return;
    untrack(() => {
      const thing = items.find((i) => i.id === asked);
      if (thing) read?.(thing);
    });
  });

  function pick(to: string): void {
    open = false;
    onselect(to);
  }

  function enter(): void {
    page?.querySelector<HTMLElement>('button:not(:disabled), input:not(:disabled), [tabindex="0"]')?.focus();
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || !chosen) return;
    const rows = [...(list?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])];
    const at = rows.findIndex((row) => row === document.activeElement);
    if (at < 0) return;
    const go = (to: number) => {
      const row = rows[(to + rows.length) % rows.length];
      row?.focus();
      const next = row?.dataset.item;
      if (next) onselect(next);
    };
    const moves: Record<string, () => void> = {
      ArrowDown: () => go(at + 1),
      ArrowUp: () => go(at - 1),
      Home: () => go(0),
      End: () => go(rows.length - 1),
      ArrowRight: enter,
      Enter: () => (open ? pick(chosen.id) : enter()),
      F2: () => onrename?.(chosen.id),
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    move();
  }
</script>

{#snippet rows(menu: boolean)}
  <!-- The bars stand beside the list of tabs, which holds tabs only. -->
  {#if loading && items.length === 0}
    <div class="flex h-row-card" data-master-loading><LoadingState scale="row" class="flex-1" /></div>
  {/if}
  <!-- svelte-ignore a11y_interactive_supports_focus (its tabs have the focus) -->
  <div
    bind:this={list}
    role="tablist"
    aria-orientation="vertical"
    aria-label={label}
    aria-busy={loading && items.length === 0 ? 'true' : undefined}
    class={menu ? 'grid gap-0.5' : 'mb-0.5 grid gap-0.5'}
    {onkeydown}
  >
    {#each items as entry (entry.id)}
      {@const on = entry.id === chosen?.id}
      {#snippet picture()}{@render mark?.(entry, menu ? 24 : 28)}{/snippet}
      <MasterRow
        {...item(entry)}
        {menu}
        leading={mark ? picture : undefined}
        id="{id}-{entry.id}"
        role="tab"
        aria-selected={on}
        aria-controls={on ? `${id}-page` : undefined}
        aria-current={undefined}
        tabindex={on ? 0 : -1}
        selected={on}
        data-item={entry.id}
        data-measure="master-row"
        onclick={() => pick(entry.id)}
      />
    {/each}
  </div>
  <!-- Not while the list is read for the first time: it would stand where the first row comes. -->
  {#if !add.hidden && !(loading && items.length === 0)}
    <MasterRow
      add
      {menu}
      line={items.length > 0}
      lead={mark ? (menu ? 24 : 28) : undefined}
      label={add.label}
      busy={add.busy ?? false}
      data-master-add
      onclick={() => {
        open = false;
        add.run();
      }}
    />
  {/if}
{/snippet}

<div
  bind:clientWidth={width}
  class={['flex min-h-0 flex-1', narrow && 'flex-col']}
  data-master={narrow ? 'narrow' : 'wide'}
>
  {#if narrow}
    <!-- The page's head: where its title stands on other pages, its end clear of the close button. -->
    <div
      bind:this={current}
      bind:offsetWidth={currentWidth}
      class="mt-page-gap mr-[calc(var(--space-page-x)+--spacing(10))] ml-page-x shrink-0 rounded-sm border border-line"
    >
      <Popover.Root bind:open>
        <Popover.Trigger>
          {#snippet child({ props })}
            {@const now = chosen ? item(chosen) : { label: add.label }}
            {#snippet currentPicture()}{#if chosen}{@render mark?.(chosen, 28)}{/if}{/snippet}
            <MasterRow
              {...now}
              leading={mark && chosen ? currentPicture : undefined}
              {...props}
              onclick={props.onclick as (event: MouseEvent) => void}
              aria-label="{label}: {now.label}"
              data-master-current
            >
              {#snippet trailing()}<ChevronDown size={14} class="shrink-0" />{/snippet}
            </MasterRow>
          {/snippet}
        </Popover.Trigger>
        <!-- As wide as the row's border, its edges on the border's. -->
        <Popover.Content
          width={currentWidth}
          over={() => current?.getBoundingClientRect() ?? new DOMRect()}
          {label}
        >
          <!-- In the panel's padding too, so the add row's line meets the panel's edges. -->
          <Menu.Scroll>{@render rows(true)}</Menu.Scroll>
        </Popover.Content>
      </Popover.Root>
    </div>
  {:else}
    <!-- An island of its own beside the page's, as high, the frame between them its edge; its first
         row level with the page's head. -->
    <IslandSide rest={DETAIL} {...paneSide('settingsList', t('settings.listWidth'))}>
      <div
        class="min-h-0 flex-1 overflow-y-auto px-2.5 pt-page-gap pb-2.5"
        data-master="list"
        data-measure="master-list"
      >
        {@render rows(false)}
      </div>
    </IslandSide>
  {/if}
  <div
    bind:this={page}
    id="{id}-page"
    role="tabpanel"
    aria-labelledby={chosen && !narrow ? `${id}-${chosen.id}` : undefined}
    class={[
      'flex min-h-0 min-w-0 flex-1 flex-col',
      // The thing's head stands at the page's top: its menu ends clear of the close button, as a
      // page head's actions do.
      !narrow && '[&_[data-detail-head]]:pr-10',
    ]}
  >
    <!-- Under the list's row, narrow, it scrolls clear of the close button. -->
    <SettingsPage under={!narrow}>
      {#if failed !== null}
        <!-- In a card, as every row of Settings that says why it could not be read. At the page's
             top beside the list, its end clear of the close button, as a page head's actions are. -->
        <CardList density="settings" class={narrow ? undefined : 'mr-10'} data-master-failed>
          <RowState {label} {failed} {onretry} />
        </CardList>
      {:else if shown && ready}
        <!-- The page that shows stays, out of reach, while the chosen one's is read. -->
        <Steady
          of={{ value: shown, pending: switching }}
          scale="row"
          inert={switching || undefined}
          data-master-page={shown.id}
        >
          {#snippet children(thing)}
            <!-- The groups of the page, as far apart as the page's own. -->
            <div class="grid grid-cols-[minmax(0,1fr)] gap-page-gap">
              {#key thing.id}{@render detail(thing)}{/key}
            </div>
          {/snippet}
        </Steady>
      {:else if shown}
        {#key shown.id}{@render detail(shown)}{/key}
      {:else if loading}
        <!-- One spinner while the list is read: in the list where it stands beside the page. -->
        {#if narrow}<LoadingState scale="panel" />{/if}
      {:else}
        {@render empty()}
      {/if}
    </SettingsPage>
  </div>
</div>
