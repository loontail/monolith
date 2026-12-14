<script lang="ts">
  // One shell terminal: xterm.js in the app's look, bound to the tab's shell
  // through its input gate, so every byte it writes names the user's key, paste or pointer event (or
  // is the emulator's reply to a query). Addresses open only through the confirm dialog; OSC 52 may
  // set the clipboard, never read it. A restart builds a new view.
  import { untrack } from 'svelte';
  import { CutText, EmptyState, ErrorState } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import { keymap, layout, links, ui } from '$lib/stores';
  import { shellPanel as panel } from '$lib/terminal';
  import { TerminalController } from '$lib/terminal/controller';
  import { tabShellKey } from '$lib/terminal/names';
  import type { ShellTab } from '$lib/terminal/panel.svelte';
  import { cn } from '@monolith/design-system/utils';

  interface Props {
    tab: ShellTab;
    name: string;
    /** The tab on screen. */
    shown: boolean;
    onrestart: () => void;
    onclose: () => void;
  }

  let { tab, name, shown, onrestart, onclose }: Props = $props();
  const t = i18n.t;

  let container: HTMLDivElement | undefined = $state();
  /** The view, once it is on the page. */
  let open = $state.raw<TerminalController | null>(null);
  let shell = $derived(t(tabShellKey(tab.kind)));

  $effect(() => {
    const el = container;
    // A new shell id (a restart) builds a new view.
    const shellId = tab.shellId;
    const id = untrack(() => tab.id);
    if (!el || !shellId) return;
    const handle = untrack(() => panel.handle(id));
    if (!handle) return;
    let focused = false;
    const view = new TerminalController(
      handle.source,
      {
        onLink: (url) => void links.request(url),
        onEvent: (event) => {
          if (event.type === 'exited') panel.markExited(id, event.exitCode ?? null, focused);
        },
        onFocusChange: (now) => {
          focused = now;
          ui.terminalFocused = now;
        },
        onTitle: (title) => panel.setTitle(id, title),
      },
      {
        gate: panel.gate(id),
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
    const mount = () => {
      view.mount(el);
      open = view;
    };
    // xterm.js measures its cells when it opens: a view whose tab is hidden (a shell
    // re-attached after a UI reload) opens only once its container has a size. Output
    // that arrives before is kept in the terminal's buffer.
    const sized = () => el.clientWidth > 0 && el.clientHeight > 0;
    const sizer = new ResizeObserver(() => {
      if (!sized()) return;
      sizer.disconnect();
      mount();
    });
    if (sized()) mount();
    else sizer.observe(el);
    return () => {
      sizer.disconnect();
      open = null;
      if (focused) ui.terminalFocused = false;
      view.dispose();
    };
  });

  let over = $derived(tab.state === 'exited' || tab.state === 'failed');

  // Its shell ended: nothing can be typed into the terminal, and the keys are the page's.
  $effect(() => {
    if (open && tab.state === 'exited') open.end();
  });

  /** The bar of a shell that ended or did not start. */
  let bar: HTMLElement | undefined = $state();

  // The user asked for the terminal on screen: it gets the keyboard, or its Restart when its shell
  // is not running.
  $effect(() => {
    if (!shown || !panel.wantsFocus) return;
    const target = over ? bar?.querySelector<HTMLElement>('button') : open;
    if (!target) return;
    panel.wantsFocus = false;
    target.focus();
  });
</script>

<div
  id="terminal-{tab.id}"
  role="tabpanel"
  aria-label={name}
  class={cn('absolute inset-0 flex flex-col', !shown && 'hidden')}
  data-terminal-view={tab.id}
>
  {#if tab.cwdFallback}
    <CutText text={t('shell.terminal.folderGone')} tip class="shrink-0 px-4 text-label text-faint" />
  {/if}
  <div bind:this={container} class="relative min-h-0 flex-1 overflow-hidden">
    {#if tab.state === 'starting'}
      <p class="pointer-events-none absolute top-0 left-4 text-label text-faint" role="status">
        {t('shell.terminal.starting', { shell })}
      </p>
    {/if}
  </div>
  {#if tab.state === 'exited'}
    <div
      bind:this={bar}
      class="flex h-row-card shrink-0 items-center border-t border-line px-4"
      data-terminal-end
    >
      <EmptyState
        scale="row"
        class="flex-1"
        text={tab.exitCode === null
          ? t('shell.terminal.endedNoCode', { shell })
          : t('shell.terminal.ended', { shell, code: String(tab.exitCode) })}
        actions={[
          { label: t('shell.terminal.restart'), onclick: onrestart },
          { label: t('shell.terminal.close'), onclick: onclose },
        ]}
      />
    </div>
  {:else if tab.state === 'failed'}
    <div
      bind:this={bar}
      class="flex h-row-card shrink-0 items-center border-t border-line px-4"
      data-terminal-end
    >
      <ErrorState
        scale="row"
        class="flex-1"
        text={t('shell.terminal.failed', { shell, message: tab.error ?? '' })}
        actions={[{ label: t('shell.terminal.restart'), onclick: onrestart }]}
      />
    </div>
  {/if}
</div>
