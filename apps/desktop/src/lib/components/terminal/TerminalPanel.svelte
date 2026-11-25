<script lang="ts">
  // The terminal panel (W3-15; decision U3; ADR 0012): the user's own shells, as tabs of
  // one or more side-by-side terminals, in the bottom panel. It is hidden at start and
  // lazy: the first open starts the default shell in the open chat's folder. New, split,
  // rename, find, clear and kill are the user's clicks; the panel never types into a
  // shell. It is never a chat view: chats keep no terminal (ADR 0008).
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ChevronUp from '@lucide/svelte/icons/chevron-up';
  import Columns2 from '@lucide/svelte/icons/columns-2';
  import Eraser from '@lucide/svelte/icons/eraser';
  import Info from '@lucide/svelte/icons/info';
  import Plus from '@lucide/svelte/icons/plus';
  import Search from '@lucide/svelte/icons/search';
  import SquareTerminal from '@lucide/svelte/icons/square-terminal';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import X from '@lucide/svelte/icons/x';
  import { Button } from '$lib/components/ui/button/index.js';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { SHORTCUT_KEYS } from '$lib/keys';
  import { layout, ui } from '$lib/stores';
  import { shellPanel as panel } from '$lib/terminal';
  import type { TerminalController } from '$lib/terminal/controller';
  import { MAX_PANES, type ShellTab } from '$lib/terminal/panel.svelte';
  import { shellNameKey, tabLabel } from '$lib/terminal/names';
  import type { ShellKind } from '$lib/terminal/shells';
  import { sizeFor } from '$lib/terminal/theme';
  import { cn } from '$lib/utils';
  import IconButton from '../IconButton.svelte';
  import FindBar from './FindBar.svelte';
  import ShellView from './ShellView.svelte';

  let { visible }: { visible: boolean } = $props();
  const t = i18n.t;

  let bodyWidth = $state(0);
  let bodyHeight = $state(0);
  let finding = $state(false);
  let renaming = $state<string | null>(null);
  let draft = $state('');
  // The mounted views by pane: the toolbar's clear and find act on the active one (read on
  // a click, so not reactive).
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const views = new Map<string, TerminalController>();

  const nameOf = (kind: ShellKind | null) => t(shellNameKey(kind));
  let active = $derived(panel.active);
  let activePane = $derived(active?.panes.find((p) => p.id === active.activePane));
  let shells = $derived(panel.detected?.shells ?? []);

  /** Columns and rows a terminal of `share` of the body's width starts with. */
  function sizeOf(share = 1) {
    return sizeFor(Math.max(320, (bodyWidth || 960) * share), Math.max(120, bodyHeight || 240));
  }

  // The first time the user opens the panel the default shell starts (nothing ran before).
  $effect(() => {
    if (visible) void panel.opened(sizeOf());
  });

  // Showing the panel, or another tab or pane, puts the keyboard in its terminal.
  $effect(() => {
    const id = activePane?.id;
    const shellId = activePane?.shellId;
    if (!visible || !id || !shellId) return;
    queueMicrotask(() => views.get(id)?.focus());
  });

  // Find belongs to the terminal it was used in: when the bar goes (its toggle, its cross, Escape)
  // or another terminal comes under it, that one gets its own selection colours back.
  $effect(() => {
    const id = activePane?.id;
    if (!finding || !id || !activePane?.shellId) return;
    return () => views.get(id)?.clearFind();
  });

  function closeFind(): void {
    finding = false;
    if (activePane) views.get(activePane.id)?.focus();
  }

  function register(paneId: string, view: TerminalController | null): void {
    if (view) views.set(paneId, view);
    else views.delete(paneId);
  }

  function newTerminal(kind: ShellKind | null = null): void {
    void panel.newTerminal(kind, sizeOf());
  }

  function split(): void {
    const panes = active?.panes.length ?? 0;
    void panel.split(sizeOf(1 / (panes + 1)));
  }

  function startRename(tab: ShellTab): void {
    renaming = tab.id;
    draft = tab.name ?? tabLabel(tab, nameOf);
  }

  function commitRename(): void {
    if (renaming) panel.rename(renaming, draft);
    renaming = null;
  }

  function onRenameKey(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      commitRename();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      renaming = null;
    }
  }

  function focusInput(node: HTMLInputElement): void {
    node.focus();
    node.select();
  }
</script>

<div data-terminal-panel class="flex h-full min-h-0 flex-col surface-side">
  <!-- A compact strip (28 px, 12 px labels): the active tab is marked by a hairline under
       it, not a pill; a tab's close button shows on hover and on the active tab. -->
  <div class="flex h-7 shrink-0 items-stretch gap-1 border-b border-line pr-1 pl-2.5">
    <span class="mr-1.5 flex shrink-0 items-center gap-1 text-label font-semibold text-fg">
      <SquareTerminal class="size-3" />{t('terminal.panel')}
    </span>
    <div
      role="tablist"
      aria-label={t('terminal.tabs')}
      class="flex min-w-0 flex-1 items-stretch overflow-x-auto overflow-y-hidden"
    >
      {#each panel.tabs as tab (tab.id)}
        {@const label = tabLabel(tab, nameOf)}
        {@const current = tab.id === panel.activeTab}
        <div
          class={cn(
            'group relative flex max-w-48 shrink-0 items-center text-caption leading-none transition-colors',
            current ? 'text-fg' : 'text-muted hover:text-fg',
          )}
        >
          {#if current}
            <span class="absolute inset-x-1.5 bottom-0 h-px bg-fg/80" aria-hidden="true"></span>
          {/if}
          {#if renaming === tab.id}
            <input
              use:focusInput
              bind:value={draft}
              onkeydown={onRenameKey}
              onblur={commitRename}
              aria-label={t('terminal.renameLabel')}
              maxlength="80"
              class="h-4.5 w-32 rounded-xs surface-ground px-1.5 text-caption text-fg ring-1 ring-primary ring-inset outline-none"
            />
          {:else}
            <button
              type="button"
              role="tab"
              aria-selected={current}
              title={activePane && current ? (activePane.startedIn ?? undefined) : undefined}
              class="flex h-full min-w-0 items-center gap-1 pr-0.5 pl-2 focus-inset"
              onclick={() => panel.select(tab.id)}
              onfocus={(e) => e.currentTarget.scrollIntoView({ inline: 'nearest', block: 'nearest' })}
              ondblclick={() => startRename(tab)}
            >
              <span class="truncate">{label}</span>
              {#if tab.panes.length > 1}<span class="text-caption text-faint">{tab.panes.length}</span>{/if}
              {#if tab.panes.some((p) => p.state === 'exited' || p.state === 'failed')}
                <span class="size-1 shrink-0 rounded-full bg-faint" aria-hidden="true"></span>
              {/if}
            </button>
            <button
              type="button"
              aria-label={t('terminal.closeTab', { name: label })}
              class={cn(
                'mr-1 grid size-4 place-items-center rounded-xs text-faint hover:bg-hover hover:text-fg focus-visible:opacity-100',
                current ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
              )}
              onclick={() => panel.closeTab(tab.id)}
            >
              <X class="size-2.5" />
            </button>
          {/if}
        </div>
      {/each}
    </div>

    <div class="flex shrink-0 items-center gap-px">
      <IconButton
        label={t('terminal.new')}
        size="icon-xs"
        onclick={() => newTerminal()}
        disabled={!panel.started}
      >
        <Plus />
      </IconButton>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          {#snippet child({ props })}
            <IconButton {...props} label={t('terminal.shells')} size="icon-xs" disabled={shells.length === 0}>
              <ChevronDown />
            </IconButton>
          {/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end" class="w-60">
          {#each shells as option (option.kind)}
            <DropdownMenu.Item onSelect={() => newTerminal(option.kind)}>
              <SquareTerminal />{t('terminal.newShell', { shell: nameOf(option.kind) })}
            </DropdownMenu.Item>
          {/each}
        </DropdownMenu.Content>
      </DropdownMenu.Root>
      <IconButton
        label={t('terminal.split')}
        size="icon-xs"
        onclick={split}
        disabled={!active || active.panes.length >= MAX_PANES}
      >
        <Columns2 />
      </IconButton>
      <IconButton
        label={t('terminal.find')}
        size="icon-xs"
        aria-pressed={finding}
        onclick={() => (finding ? closeFind() : (finding = true))}
        disabled={!activePane?.shellId}
      >
        <Search />
      </IconButton>
      <IconButton
        label={t('terminal.clear')}
        size="icon-xs"
        onclick={() => activePane && views.get(activePane.id)?.clear()}
        disabled={!activePane?.shellId}
      >
        <Eraser />
      </IconButton>
      <IconButton
        label={t('terminal.kill')}
        size="icon-xs"
        onclick={() => activePane && panel.kill(activePane.id)}
        disabled={!activePane}
      >
        <Trash2 />
      </IconButton>
      <span class="mx-1 h-3.5 w-px bg-line" aria-hidden="true"></span>
      <!-- W3-13: the panel fills the centre, and back. -->
      <IconButton
        label={layout.bottomMaximized ? t('terminal.restore') : t('terminal.maximize')}
        size="icon-xs"
        aria-pressed={layout.bottomMaximized}
        onclick={() => (layout.bottomMaximized = !layout.bottomMaximized)}
      >
        {#if layout.bottomMaximized}<ChevronDown />{:else}<ChevronUp />{/if}
      </IconButton>
      <IconButton
        label={t('terminal.hide')}
        size="icon-xs"
        keys={SHORTCUT_KEYS.terminal}
        onclick={() => ui.toggleBottom('terminal')}
      >
        <X />
      </IconButton>
    </div>
  </div>

  {#if panel.started && !panel.tipSeen}
    <div
      class="flex shrink-0 items-start gap-2 border-b border-line surface-side px-3 py-2 text-label text-muted"
    >
      <Info class="mt-0.5 size-3.5 shrink-0" />
      <p class="min-w-0 flex-1 leading-[1.5]">{t('terminal.tip')}</p>
      <Button size="sm" variant="ghost" onclick={() => panel.dismissTip()}>{t('terminal.tipDismiss')}</Button>
    </div>
  {/if}

  <div class="relative min-h-0 flex-1" bind:clientWidth={bodyWidth} bind:clientHeight={bodyHeight}>
    {#each panel.tabs as tab (tab.id)}
      <div class={cn('absolute inset-0 flex', tab.id !== panel.activeTab && 'hidden')}>
        {#each tab.panes as pane, i (pane.id)}
          {#if i > 0}<div class="w-px shrink-0 bg-line" aria-hidden="true"></div>{/if}
          <ShellView
            {pane}
            label={tabLabel(tab, nameOf)}
            active={tab.panes.length > 1 && pane.id === tab.activePane}
            {register}
            onrestart={(id) => void panel.restart(id, sizeOf(1 / tab.panes.length))}
          />
        {/each}
      </div>
    {/each}
    {#if panel.tabs.length === 0 && panel.started}
      <div class="absolute inset-0 grid place-items-center p-6 text-center text-base text-muted">
        <div class="flex flex-col items-center gap-3">
          {#if panel.problem}
            <p>{t('terminal.problem', { message: panel.problem })}</p>
          {:else if panel.detected && panel.detected.shells.length === 0}
            <p>{t('terminal.noShell')}</p>
          {/if}
          {#if shells.length > 0}
            <Button size="sm" variant="secondary" onclick={() => newTerminal()}>
              <Plus />{t('terminal.new')}
            </Button>
          {/if}
        </div>
      </div>
    {/if}
    {#if finding && activePane?.shellId}
      <FindBar
        target={activePane.shellId}
        find={(query, backwards) => views.get(activePane.id)?.find(query, backwards) ?? false}
        onclose={closeFind}
      />
    {/if}
  </div>
</div>
