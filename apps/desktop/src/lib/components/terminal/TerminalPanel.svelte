<script lang="ts">
  // The terminal panel: the user's own shells, one per tab. It is hidden at
  // start and lazy: the first opening starts the default shell in the open chat's folder, or attaches
  // the shells a UI reload left running. Starting and ending one are the user's clicks and keys; the
  // panel never types into a shell. It is never a chat view: chats keep no terminal.
  import { tick, untrack } from 'svelte';
  import { EmptyState, IconButton } from '@monolith/design-system';
  import { Plus, X } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app, keymap, layout, ui } from '$lib/stores';
  import { shellPanel as panel } from '$lib/terminal';
  import { tabName, tabShellKey } from '$lib/terminal/names';
  import type { ShellTab } from '$lib/terminal/panel.svelte';
  import { PANEL_INSET, sizeFor } from '$lib/terminal/theme';
  import { cn } from '@monolith/design-system/utils';
  import ShellView from './ShellView.svelte';
  import TerminalTab from './TerminalTab.svelte';

  let { visible }: { visible: boolean } = $props();
  const t = i18n.t;

  let root: HTMLElement | undefined = $state();
  let list: HTMLElement | undefined = $state();
  let body: HTMLElement | undefined = $state();

  const nameOf = (tab: ShellTab) => tabName(tab, (kind) => t(tabShellKey(kind)), app.projects);

  /** What a new shell starts with; its view measures again. */
  function measure(): void {
    if (body && body.clientWidth > 0)
      panel.measured(sizeFor(body.clientWidth, body.clientHeight, PANEL_INSET));
  }

  $effect(() => {
    if (visible)
      untrack(() => {
        measure();
        void panel.opened();
      });
    else panel.wantsFocus = false;
  });

  // On screen, the size stays the panel's while it is dragged or the window changes.
  $effect(() => {
    if (!visible || !body) return;
    const sizes = new ResizeObserver(measure);
    sizes.observe(body);
    return () => sizes.disconnect();
  });

  // The user went on to something else while a shell started: the focus stays there.
  function onfocusin(event: FocusEvent): void {
    if (event.target instanceof Node && !root?.contains(event.target)) panel.wantsFocus = false;
  }

  function newTerminal(): void {
    measure();
    void panel.newTerminal();
  }

  function restart(id: string): void {
    measure();
    void panel.restart(id);
  }

  /** Ends a shell. Without any tab there is nothing to show: the next opening starts a shell. */
  function close(id: string): void {
    panel.close(id);
    if (panel.tabs.length === 0) layout.setTerminal(false);
    else panel.wantsFocus = true;
  }

  // ---- The tabs ----

  const element = (id: string): HTMLElement | null =>
    list?.querySelector<HTMLElement>(`[data-terminal-tab="${CSS.escape(id)}"]`) ?? null;

  function tabOf(target: EventTarget | null): string | undefined {
    if (!(target instanceof Element)) return undefined;
    return target.closest<HTMLElement>('[data-terminal-tab]')?.dataset.terminalTab;
  }

  /** How wide an edge fades that has tabs beyond it, px (as the window's strip). */
  const FADE_PX = 24;
  /** Tabs are out of view beyond the left or the right edge: that edge fades. */
  let beyond = $state({ left: false, right: false });

  /** What is beyond the edges now; the tab on screen does not follow it. */
  function edges(): void {
    if (!list) return;
    const left = list.scrollLeft > 0;
    const right = list.scrollLeft + list.clientWidth < list.scrollWidth - 1;
    untrack(() => {
      if (left !== beyond.left || right !== beyond.right) beyond = { left, right };
    });
  }

  // The tab on screen stays in view, clear of a fade, also when the row gets narrower.
  $effect(() => {
    const row = list;
    const id = panel.activeTab;
    void panel.tabs.length;
    if (!row || id === null) return;
    const reveal = () => {
      const tab = element(id);
      if (!tab) return;
      const left = tab.offsetLeft - row.offsetLeft;
      const right = left + tab.offsetWidth;
      const before = left <= 0 ? 0 : FADE_PX;
      const after = right >= row.scrollWidth ? 0 : FADE_PX;
      if (left - before < row.scrollLeft) row.scrollLeft = left - before;
      else if (right + after > row.scrollLeft + row.clientWidth)
        row.scrollLeft = right + after - row.clientWidth;
      edges();
    };
    const sizes = new ResizeObserver(reveal);
    sizes.observe(row);
    for (const child of row.children) sizes.observe(child);
    return () => sizes.disconnect();
  });

  /** The row has no scroll bar: the wheel and a sideways swipe move it. */
  function onwheel(event: WheelEvent): void {
    if (!list) return;
    list.scrollLeft += Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
  }

  function onclick(event: MouseEvent): void {
    const id = tabOf(event.target);
    if (id) panel.select(id, true);
  }

  async function focusTab(): Promise<void> {
    await tick();
    if (panel.activeTab !== null) element(panel.activeTab)?.focus({ preventScroll: true });
  }

  function onkeydown(event: KeyboardEvent): void {
    const id = tabOf(event.target);
    if (!id || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    const ids = panel.tabs.map((tab) => tab.id);
    const at = ids.indexOf(id);
    const go = (to: number) => {
      const next = ids[(to + ids.length) % ids.length];
      if (next !== undefined) panel.select(next);
      void focusTab();
    };
    if (event.key === 'ArrowLeft') go(at - 1);
    else if (event.key === 'ArrowRight') go(at + 1);
    else if (event.key === 'Home') go(0);
    else if (event.key === 'End') go(-1);
    else if (event.key === 'Enter' || event.key === ' ') panel.select(id, true);
    else if (event.key === 'Delete') {
      close(id);
      // The keys stay in the row.
      panel.wantsFocus = false;
      void focusTab();
    } else return;
    event.preventDefault();
  }
</script>

<svelte:window {onfocusin} />

<div bind:this={root} data-terminal-panel data-pane class="flex h-full min-h-0 flex-col surface-side">
  <!-- A pane's head, 44 high as every pane's. The first tab's name starts 16 px in, where the other
       panels' titles and the shell's prompt (styles/editor.css) do: the head's 6 and the tab's own 10.
       The close button stands as far in as the first tab, so its cross ends about as far from the
       right edge as that name starts. -->
  <div class="flex h-bar shrink-0 items-center gap-2 px-1.5" data-pane-head data-measure="terminal-head">
    {#if panel.tabs.length > 0}
      <div
        bind:this={list}
        role="tablist"
        tabindex="-1"
        aria-label={t('shell.terminal.tabs')}
        class={cn(
          'flex min-w-0 items-center gap-2 overflow-hidden',
          beyond.left && 'mask-l-from-[calc(100%-24px)]',
          beyond.right && 'mask-r-from-[calc(100%-24px)]',
        )}
        onscroll={edges}
        {onclick}
        {onkeydown}
        {onwheel}
        data-terminal-tabs
      >
        {#each panel.tabs as tab (tab.id)}
          <TerminalTab
            {tab}
            name={nameOf(tab)}
            active={tab.id === panel.activeTab}
            stop={tab.id === panel.activeTab}
            onclose={() => close(tab.id)}
          />
        {/each}
      </div>
    {/if}
    <!-- With no shell found it would start nothing: the panel says so below, and Settings is where to pick one. -->
    <IconButton
      label={t('shell.terminal.new')}
      icon={Plus}
      iconSize={16}
      why={panel.noShell ? t('shell.terminal.noShell') : undefined}
      onclick={newTerminal}
      data-terminal-new
    />
    <div class="flex-1"></div>
    <IconButton
      label={t('shell.terminal.close')}
      keys={keymap.caps('terminal')}
      icon={X}
      iconSize={16}
      onclick={() => layout.setTerminal(false)}
      data-terminal-hide
    />
  </div>

  <div bind:this={body} class="relative min-h-0 flex-1">
    {#each panel.tabs as tab (tab.id)}
      <ShellView
        {tab}
        name={nameOf(tab)}
        shown={visible && tab.id === panel.activeTab}
        onrestart={() => restart(tab.id)}
        onclose={() => close(tab.id)}
      />
    {/each}
    {#if panel.noShell}
      <EmptyState
        title={t('shell.terminal.noShell')}
        actions={[
          {
            label: t('shell.terminal.settings'),
            onclick: () => ui.openSettings('editor', { row: 'terminal-shell' }),
          },
        ]}
      />
    {/if}
  </div>
</div>
