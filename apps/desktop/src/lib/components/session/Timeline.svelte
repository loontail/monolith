<script lang="ts">
  // The Chat tab until the mirror arrives (docs/design/ui-sessions.md 3): the chat's events
  // as a plain list (prompts, tool calls, decisions, turns). All text is shown as text.
  import MessageSquare from '@lucide/svelte/icons/message-square';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { Value } from '$lib/ipc/client';
  import type { SessionEvent } from '$lib/runtime/types';

  let { events }: { events: SessionEvent[] } = $props();
  const t = i18n.t;

  interface Row {
    seq: number;
    ts: number;
    label: MessageKey;
    text: string;
    tone: 'user' | 'tool' | 'decision' | 'meta' | 'error';
  }

  const str = (v: Value | undefined): string => (typeof v === 'string' ? v : '');

  function row(e: SessionEvent): Row | null {
    const p = (
      e.payload !== null && typeof e.payload === 'object' && !Array.isArray(e.payload) ? e.payload : {}
    ) as Record<string, Value>;
    const base = { seq: e.seq, ts: e.ts };
    switch (e.kind.type) {
      case 'userPrompt':
        return { ...base, label: 'timeline.prompt', text: str(p.prompt) || str(p.text), tone: 'user' };
      case 'agentText':
        return { ...base, label: 'timeline.agent', text: str(p.text) || str(p.delta), tone: 'meta' };
      case 'toolCallStarted':
        return { ...base, label: 'timeline.tool', text: str(p.toolName) || str(p.name), tone: 'tool' };
      case 'toolCallFailed':
        return {
          ...base,
          label: 'timeline.toolFailed',
          text: str(p.toolName) || str(p.error),
          tone: 'error',
        };
      case 'interactionOpened': {
        const request = p.request as Record<string, Value> | undefined;
        return { ...base, label: 'timeline.cardOpened', text: str(request?.title), tone: 'decision' };
      }
      case 'interactionAnswered':
        return {
          ...base,
          label: p.handedBack === true ? 'timeline.handedBack' : 'timeline.answered',
          text: str(p.optionId),
          tone: 'decision',
        };
      case 'interactionClosed':
        return { ...base, label: 'timeline.cardClosed', text: str(p.reason), tone: 'decision' };
      case 'turnCompleted':
        return { ...base, label: 'timeline.turnDone', text: '', tone: 'meta' };
      case 'turnFailed':
        return { ...base, label: 'timeline.turnFailed', text: str(p.error), tone: 'error' };
      case 'processStarted':
        return { ...base, label: 'timeline.started', text: str(p.cliVersion), tone: 'meta' };
      case 'processExited':
        return {
          ...base,
          label: 'timeline.exited',
          text: typeof p.exitCode === 'number' ? String(p.exitCode) : '',
          tone: 'meta',
        };
      case 'warning':
        return { ...base, label: 'timeline.warning', text: str(p.code), tone: 'error' };
      default:
        return null;
    }
  }

  let rows = $derived(events.map(row).filter((r): r is Row => r !== null));
  const time = (ts: number) =>
    new Date(ts).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
</script>

<div class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-card">
  {#if rows.length === 0}
    <div class="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
      <MessageSquare class="size-5 text-faint" />
      <p class="max-w-72 text-[13px] text-muted-foreground">{t('timeline.empty')}</p>
    </div>
  {:else}
    <ol class="min-h-0 flex-1 overflow-y-auto px-4 py-3" aria-label={t('timeline.label')}>
      {#each rows as r, i (`${r.seq}-${i}`)}
        <li class="flex gap-3 py-1.5 text-[13px] leading-5">
          <span
            class="w-[4.5rem] shrink-0 font-mono text-[11.5px] leading-5 whitespace-nowrap text-faint tabular-nums"
          >
            {time(r.ts)}
          </span>
          <span
            class={[
              'w-24 shrink-0 text-[12px] leading-5',
              r.tone === 'user' && 'text-foreground',
              r.tone === 'decision' && 'text-state-attention',
              r.tone === 'error' && 'text-state-error',
              (r.tone === 'tool' || r.tone === 'meta') && 'text-muted-foreground',
            ]}
          >
            {t(r.label)}
          </span>
          <span
            class={[
              'min-w-0 flex-1 whitespace-pre-wrap select-text [overflow-wrap:anywhere]',
              r.tone === 'tool' && 'font-mono text-[12.5px]',
              r.tone === 'user' ? 'text-foreground' : 'text-body',
            ]}
          >
            {r.text}
          </span>
        </li>
      {/each}
    </ol>
  {/if}
</div>
