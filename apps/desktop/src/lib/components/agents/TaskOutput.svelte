<script lang="ts">
  // A command's output in its view: read first for the
  // click that opened the view (`visible: false`, the passive tail where it can be), then every 2 s
  // while the view shows, the window is seen and the command runs (`visible: true`, the
  // view-open grant; the runtime keeps its rates), and once more after its end. Closed, nothing is
  // read. It shows as a terminal shows it: monospace, in its colours (the SGR the runtime keeps),
  // a line a carriage return wrote over as it was left, its links as the chat's. It follows the
  // end as more comes, unless the user scrolled up from it; Copy takes the text without colours.
  import { onMount } from 'svelte';
  import type { CommandNode } from '$lib/agents/model';
  import { formatBytes } from '$lib/chat/composer';
  import { Button, CopyButton } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { ansiLine, ansiStart } from '$lib/workspace/ansi';
  import TerminalText from './TerminalText.svelte';

  let { session, node }: { session: LiveSession; node: CommandNode } = $props();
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

<div class="group relative" data-agent-output>
  {#if out?.error}
    <div class="grid justify-items-start gap-1 px-3.5 py-[11px]" role="alert">
      <p class="text-label wrap-anywhere text-error">
        {t('agents.output.failed', { reason: out.error.message })}
      </p>
      <Button variant="ghost" size="sm" class="-ml-2" busy={out.loading} onclick={() => read(false)}>
        {t('ui.tryAgain')}
      </Button>
    </div>
  {:else if !out?.view}
    <p class="px-3.5 py-[11px] text-label text-muted">
      {out?.loading ? t('ui.loading') : t('agents.output.none')}
    </p>
  {:else if plain.trim() === ''}
    <p class="px-3.5 py-[11px] text-label text-muted">{t('agents.output.none')}</p>
  {:else}
    <pre
      bind:this={box}
      {onscroll}
      class="max-h-[360px] overflow-auto px-3.5 py-[11px] font-mono text-caption wrap-anywhere whitespace-pre-wrap select-text"
      data-agent-output-text>{#await import('../chat/rows/cards/OutputText.svelte')}<TerminalText
          {lines}
        />{:then m}<TerminalText {lines} links={m.default} />{/await}</pre>
    <span class="absolute top-1.5 right-1.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
      <CopyButton size="sm" text={plain} />
    </span>
    {#if out.view.truncated}
      <p class="border-t border-line px-3.5 py-2 text-label text-muted" data-agent-output-cut>
        {t('agents.output.cut', { size: formatBytes(out.view.totalBytes) })}
      </p>
    {/if}
  {/if}
</div>
