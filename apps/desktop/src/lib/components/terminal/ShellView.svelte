<script lang="ts">
  // One shell terminal (W3-15): xterm.js in the app's theme, bound to the pane's shell through
  // its input gate, so every byte it writes names the user's key, paste or pointer event
  // (or is the emulator's reply to a query). Addresses open only through the confirm
  // dialog; OSC 52 may set the clipboard, never read it. A restart builds a new view.
  import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
  import X from '@lucide/svelte/icons/x';
  import { untrack } from 'svelte';
  import { Button } from '$lib/components/ui/button/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { keymap, layout, links, ui } from '$lib/stores';
  import { shellPanel as panel } from '$lib/terminal';
  import { TerminalController } from '$lib/terminal/controller';
  import { shellNameKey } from '$lib/terminal/names';
  import type { ShellPane } from '$lib/terminal/panel.svelte';
  import { cn } from '$lib/utils';

  let {
    pane,
    label,
    active,
    register,
    onrestart,
  }: {
    pane: ShellPane;
    label: string;
    /** The pane the tab's actions (clear, find, kill) act on. */
    active: boolean;
    register: (paneId: string, view: TerminalController | null) => void;
    onrestart: (paneId: string) => void;
  } = $props();
  const t = i18n.t;

  let container: HTMLDivElement | undefined = $state();
  let shell = $derived(t(shellNameKey(pane.kind)));

  $effect(() => {
    const el = container;
    // A new shell id (a restart) builds a new view.
    const shellId = pane.shellId;
    const paneId = untrack(() => pane.id);
    if (!el || !shellId) return;
    const handle = untrack(() => panel.handle(paneId));
    if (!handle) return;
    let focused = false;
    const view = new TerminalController(
      handle.source,
      {
        onLink: (url) => void links.request(url),
        onEvent: (event) => {
          if (event.type === 'exited') panel.markExited(paneId, event.exitCode ?? null);
        },
        onFocusChange: (now) => {
          focused = now;
          ui.terminalFocused = now;
          if (now) panel.focusPane(paneId);
        },
        onTitle: (title) => panel.setTitle(paneId, title),
      },
      {
        gate: panel.gate(paneId),
        search: true,
        webLinks: true,
        osc52: true,
        bound: (event) =>
          keymap.match(event, {
            terminal: true,
            modal: false,
            chat: false,
            file: layout.active.kind === 'file',
          }) !== null,
      },
    );
    view.host.dataset.shell = shellId;
    register(paneId, view);
    // xterm.js measures its cells when it opens: a view whose tab is hidden (a shell
    // re-attached after a UI reload) opens only once its container has a size. Output
    // that arrives before is kept in the terminal's buffer.
    const shown = () => el.clientWidth > 0 && el.clientHeight > 0;
    const sizer = new ResizeObserver(() => {
      if (!shown()) return;
      sizer.disconnect();
      view.mount(el);
      // The user just showed it (a click on its tab): the keyboard goes to it, as the
      // panel does for views that were already open.
      const focused = document.activeElement;
      if (focused === document.body || el.closest('[data-terminal-panel]')?.contains(focused)) view.focus();
    });
    if (shown()) view.mount(el);
    else sizer.observe(el);
    return () => {
      sizer.disconnect();
      register(paneId, null);
      if (focused) ui.terminalFocused = false;
      view.dispose();
    };
  });
</script>

<div
  class={cn(
    'relative flex min-h-0 min-w-0 flex-1 flex-col surface-side',
    active ? 'inset-ring-1 inset-ring-line-strong' : 'opacity-[0.92]',
  )}
>
  <div
    bind:this={container}
    role="group"
    aria-label={t('terminal.view', { name: label })}
    class="monolith-terminal-frame relative min-h-0 flex-1 overflow-hidden"
  ></div>
  {#if pane.state === 'starting'}
    <p class="pointer-events-none absolute top-3 left-3 text-label text-faint">
      {t('terminal.starting', { shell })}
    </p>
  {/if}
  {#if pane.cwdFallback && pane.state === 'running'}
    <p class="pointer-events-none absolute right-3 bottom-2 text-caption text-faint">
      {t('terminal.cwdFallback')}
    </p>
  {/if}
  {#if pane.state === 'exited' || pane.state === 'failed'}
    <div class="flex shrink-0 items-center gap-2 border-t border-line px-3 py-1.5 text-label text-muted">
      <span class="min-w-0 flex-1 truncate">
        {#if pane.state === 'failed'}
          {t('terminal.failed', { shell, message: pane.error ?? '' })}
        {:else if pane.exitCode !== null}
          {t('terminal.exited', { shell, code: String(pane.exitCode) })}
        {:else}
          {t('terminal.exitedNoCode', { shell })}
        {/if}
      </span>
      <Button size="sm" variant="ghost" onclick={() => onrestart(pane.id)}>
        <RotateCcw />{t('terminal.restart')}
      </Button>
      <Button size="sm" variant="ghost" onclick={() => panel.kill(pane.id)}>
        <X />{t('terminal.kill')}
      </Button>
    </div>
  {/if}
</div>
