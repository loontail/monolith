<script lang="ts">
  // A command in its view, as a terminal: its whole command line on top, to copy, then its output,
  // read first for the click that opened the view (`visible: false`, the passive tail where it can
  // be), then every 2 s while the view shows, the window is seen and the command runs (`visible:
  // true`, the view-open grant; the runtime keeps its rates), and once more after its end. Closed,
  // nothing is read. The output shows as a terminal shows it: monospace, in its colours (the SGR
  // the runtime keeps), a line a carriage return wrote over as it was left, its links as the
  // chat's. It follows the end as more comes, unless the user scrolled up from it; its Copy takes
  // the text without colours. Under it how much of it shows ("The last 8 KB of 41 KB") and, while
  // it runs, that it is live.
  import { onMount } from 'svelte';
  import type { CommandNode } from '$lib/agents/model';
  import { formatBytes } from '$lib/chat/composer';
  import { Button, CopyButton, CutText, Spinner } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { ansiLine, ansiStart } from '$lib/workspace/ansi';
  import VisibleText from '../cards/VisibleText.svelte';
  import TerminalText from './TerminalText.svelte';

  let { session, node, command }: { session: LiveSession; node: CommandNode; command: string } = $props();
  const t = i18n.t;

  /** How often it is read again while it shows and runs. */
  const REFRESH_MS = 2_000;

  let taskId = $derived(node.taskId);
  let out = $derived(taskId ? (session.parts.activity.outputs.get(taskId) ?? null) : null);
  let running = $derived(node.state === 'working');
  let text = $derived(out?.view?.text ?? '');
  /** Its lines as runs of one colour; a colour goes on into the next line, as in a terminal. */
  let lines = $derived.by(() => {
    const carry = ansiStart();
    return text
      .replace(/\n$/u, '')
      .split('\n')
      .map((line) => ansiLine(line, carry));
  });
  /** What it says, without its colours. */
  let plain = $derived(lines.map((line) => line.map((run) => run.text).join('')).join('\n'));
  /** How much of it shows, where that is its end only. */
  let shown = $derived(out?.view?.truncated ? new TextEncoder().encode(text).length : 0);

  /** Within this many pixels of its end the output counts as at its end, and follows what comes. */
  const AT_END_PX = 24;
  let box: HTMLElement | null = $state(null);
  let follow = true;
  function onscroll(): void {
    if (box) follow = box.scrollHeight - box.scrollTop - box.clientHeight <= AT_END_PX;
  }
  $effect(() => {
    void lines;
    if (box && follow) box.scrollTop = box.scrollHeight;
  });

  function read(visible: boolean): void {
    if (taskId) void sessions.activity.readOutput(session, taskId, visible);
  }

  onMount(() => read(false));

  // While it runs: every 2 s, when the window is seen. After its end: once more.
  let ran = false;
  $effect(() => {
    if (!running) {
      if (ran) read(true);
      ran = false;
      return;
    }
    ran = true;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') read(true);
    }, REFRESH_MS);
    return () => clearInterval(timer);
  });
</script>

<div class="overflow-hidden rounded-md border border-line surface-ground" data-agent-output>
  {#if command !== ''}
    <div
      class="flex items-start gap-2 border-b border-line py-card-y pr-2 pl-card-in font-mono text-label leading-name"
      data-agent-command
    >
      <span class="min-w-0 flex-1 wrap-anywhere whitespace-pre-wrap select-text">
        <span class="text-faint select-none" aria-hidden="true">$&nbsp;</span><VisibleText text={command} />
      </span>
      <!-- Centred on the first line; its sign ends where the foot's words do. -->
      <span class="flex h-[1lh] shrink-0 items-center">
        <CopyButton size="sm" text={command} label={t('work.copyCommand')} tip="left" />
      </span>
    </div>
  {/if}
  {#if !node.taskId}
    <!-- The CLI names no task of it: there is no output to read. -->
  {:else if out?.error}
    <div class="grid justify-items-start gap-1 px-card-in py-2.5" role="alert">
      <p class="text-label wrap-anywhere text-error">
        {t('agents.output.failed', { reason: out.error.message })}
      </p>
      <Button variant="ghost" size="sm" class="-ml-2.5" busy={out.loading} onclick={() => read(false)}>
        {t('ui.tryAgain')}
      </Button>
    </div>
  {:else if !out?.view || plain.trim() === ''}
    <p class="px-card-in py-2.5 text-label text-muted">
      {out?.loading && !out.view ? t('ui.loading') : t('agents.output.none')}
    </p>
  {:else}
    <div class="group relative">
      <pre
        bind:this={box}
        {onscroll}
        class="max-h-console overflow-auto px-card-in py-2.5 font-mono text-caption wrap-anywhere whitespace-pre-wrap select-text"
        data-agent-output-text>{#await import('../chat/rows/cards/OutputText.svelte')}<TerminalText
            {lines}
          />{:then m}<TerminalText {lines} links={m.default} />{/await}</pre>
      <!-- Under the command's Copy, centred on the first line. -->
      <span class="absolute top-1.5 right-2 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
        <CopyButton size="sm" text={plain} label={t('agents.output.copy')} tip="left" />
      </span>
    </div>
  {/if}
  {#if node.taskId && (shown > 0 || running)}
    <p
      class="flex items-center gap-2 border-t border-line px-card-in py-1.5 text-caption text-faint"
      data-agent-output-foot
    >
      {#if shown > 0 && out?.view}
        <CutText
          text={t('agents.output.cut', { shown: formatBytes(shown), size: formatBytes(out.view.totalBytes) })}
          data-agent-output-cut
        />
      {/if}
      <span class="min-w-2 flex-1"></span>
      {#if running}
        <Spinner size={9} />
        <span>{t('agents.output.live')}</span>
      {/if}
    </p>
  {/if}
</div>
