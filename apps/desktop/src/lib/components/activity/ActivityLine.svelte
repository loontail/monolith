<script lang="ts">
  // The activity line between the conversation and the composer (ux-audit P0-2, W3-01a): what
  // the turn does now, in precedence order ("Waiting for you · Bash [Show]", "Running cargo
  // test · 41s", "Agent Explore · 3 tools · 12s", "Thinking · 14s · ~2.3k tokens", "Writing ·
  // ↓ 840 tokens", "Compacting context", "Retrying 2/10 in 8s", "1 message queued", else
  // "Working"), and the background work counted from the CLI's live set ("2 agents · 1
  // command"), which opens the Activity tab. It replaces wave 1's Working row in the list, so
  // no row order can hide it. "Run in background" shows on a foreground Bash or Agent call
  // after 2 s. Every button is the user's click; the clock only redraws. W3-01c: Claude's
  // unfinished checklist is a chip here ("Checklist 1/4"), which expands it above the line;
  // it replaces the sticky todo card (ux-audit P0-2, P2-2).
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import Layers from '@lucide/svelte/icons/layers';
  import ListTodo from '@lucide/svelte/icons/list-todo';
  import { backgroundCounts, canMoveToBackground, lineState } from '$lib/activity/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions, ui } from '$lib/stores';
  import type { CardEntry } from '$lib/stores/cards.svelte';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { cn } from '$lib/utils';
  import TodoCard from '../chat/TodoCard.svelte';
  import { COUNT_LABEL } from './kinds';
  import { lineText } from './lineText';

  let { session, cwd }: { session: LiveSession; cwd: string | null } = $props();
  const t = i18n.t;

  /** The tool a card asks about: a permission's tool name, else the card's title. */
  function cardTool(entry: CardEntry): string {
    const p = entry.request.payload;
    const name = p !== null && typeof p === 'object' && !Array.isArray(p) ? p.toolName : null;
    return typeof name === 'string' && name ? name : entry.request.title;
  }

  let activity = $derived(session.parts.activity);
  let line = $derived(
    lineState({
      working: session.working,
      cards: session.openCards.map((c) => ({ requestId: c.request.id, tool: cardTool(c) })),
      items: session.timeline.items,
      turnStartedAt: session.timeline.turnStartedAt,
      turnOutput: session.timeline.turnOutput,
      retrying: session.retrying,
      queued: session.timeline.queued.length,
    }),
  );
  let counts = $derived(backgroundCounts(activity.liveTasks, activity.schedule));
  let shown = $derived(line !== null || counts.length > 0);
  // Claude's checklist while something of it is left (the chip and what it expands).
  let todos = $derived(session.timeline.todos);
  let todosDone = $derived(todos.filter((x) => x.status === 'completed').length);
  let checklist = $derived(todos.length > 0 && todosDone < todos.length);
  let checklistOpen = $derived(checklist && activity.checklistOpen);

  // The seconds tick while something is timed (display only).
  let now = $state(Date.now());
  $effect(() => {
    if (!shown) return;
    now = Date.now();
    const timer = setInterval(() => (now = Date.now()), 1000);
    return () => clearInterval(timer);
  });

  let text = $derived(line ? lineText(line, now, t, cwd) : null);
  // The foreground call "Run in background" would move (Ctrl+B parity).
  let movable = $derived.by(() => {
    if (!line || !session.running) return null;
    const movable =
      (line.kind === 'tool' && (line.item.name === 'Bash' || line.item.name === 'PowerShell')) ||
      line.kind === 'agent';
    return movable && canMoveToBackground(line.since, now) ? line.item.key : null;
  });
  let moving = $state(false);

  async function moveToBackground(toolUseId: string): Promise<void> {
    if (moving) return;
    moving = true;
    try {
      await sessions.activity.moveToBackground(session, toolUseId);
    } finally {
      moving = false;
    }
  }

  function openActivity(): void {
    ui.panelTab = 'activity';
    ui.panelOpen = true;
  }

  let countText = $derived(
    counts.map((c) => t(COUNT_LABEL[c.kind][c.count === 1 ? 0 : 1], { count: c.count })).join(' · '),
  );
</script>

{#if shown && checklistOpen}
  <div
    class="mb-1.5 max-h-56 overflow-y-auto rounded-lg border border-border bg-card/95 px-3.5 py-2.5"
    id={`checklist-${session.id}`}
    data-activity-checklist-open
  >
    <TodoCard {todos} collapsible={false} />
  </div>
{/if}
{#if shown}
  <div
    class={cn(
      'mb-2 flex h-8 min-w-0 items-center gap-2 rounded-lg border bg-card/80 px-3 text-[12.5px]',
      line?.kind === 'waiting' ? 'border-state-attention/40' : 'border-border',
    )}
    role="group"
    aria-label={t('activity.line.label')}
    data-activity-line={line?.kind ?? 'background'}
  >
    {#if line?.kind === 'waiting' && text}
      {@const requestId = line.requestId}
      <CircleAlert class="size-3.5 shrink-0 text-state-attention" />
      <span class="shrink-0 font-medium text-state-attention">{text.label}</span>
      <span class="shrink-0 text-faint" aria-hidden="true">·</span>
      <span class="min-w-0 truncate text-body" title={text.title}>{text.target}</span>
      {#each text.facts as fact (fact)}
        <span class="shrink-0 text-faint tabular-nums">{fact}</span>
      {/each}
      <button
        type="button"
        class="shrink-0 rounded-md px-1.5 text-[12px] leading-5 font-medium text-state-attention hover:bg-hover"
        onclick={() => sessions.requestFocus(requestId)}
      >
        {t('activity.line.show')}
      </button>
    {:else if text}
      <span class="grid size-3.5 shrink-0 place-items-center" aria-hidden="true">
        <span class="line-dot size-2 rounded-full bg-state-working"></span>
      </span>
      <span class="shimmer shrink-0">{text.label}</span>
      {#if text.target}
        <span class="min-w-0 truncate font-mono text-[12px] text-body" title={text.title}>{text.target}</span>
      {/if}
      {#each text.facts as fact (fact)}
        <span class="shrink-0 text-faint" aria-hidden="true">·</span>
        <span class="shrink-0 text-faint tabular-nums">{fact}</span>
      {/each}
    {:else}
      <Layers class="size-3.5 shrink-0 text-muted-foreground" />
      <span class="shrink-0 text-muted-foreground">{t('activity.line.background')}</span>
    {/if}
    <span class="min-w-2 flex-1"></span>
    {#if movable}
      <button
        type="button"
        class="shrink-0 rounded-md border border-border-strong px-2 text-[11.5px] leading-[20px] text-muted-foreground transition-colors duration-150 hover:bg-hover hover:text-foreground disabled:opacity-40"
        title={t('activity.line.runInBackground.hint')}
        disabled={moving}
        data-run-in-background
        onclick={() => void moveToBackground(movable)}
      >
        {t('activity.line.runInBackground')}
      </button>
    {/if}
    {#if checklist}
      <button
        type="button"
        class={cn(
          'flex shrink-0 items-center gap-1.5 rounded-md px-1.5 text-[12px] leading-5 text-muted-foreground transition-colors duration-150 hover:bg-hover hover:text-foreground',
          checklistOpen && 'bg-selected text-foreground',
        )}
        aria-expanded={checklistOpen}
        aria-controls={checklistOpen ? `checklist-${session.id}` : undefined}
        title={t(checklistOpen ? 'activity.checklist.chip.hide' : 'activity.checklist.chip.hint')}
        data-checklist-chip
        onclick={() => (activity.checklistOpen = !activity.checklistOpen)}
      >
        <ListTodo class="size-3.5" />
        <span class="tabular-nums">
          {t('activity.checklist.chip', { done: todosDone, total: todos.length })}
        </span>
      </button>
    {/if}
    {#if counts.length > 0}
      <button
        type="button"
        class="flex shrink-0 items-center gap-1.5 rounded-md px-1.5 text-[12px] leading-5 text-muted-foreground transition-colors duration-150 hover:bg-hover hover:text-foreground"
        title={t('activity.line.open')}
        data-activity-counts
        onclick={openActivity}
      >
        <Layers class="size-3.5" />
        <span class="tabular-nums">{countText}</span>
      </button>
    {/if}
  </div>
{/if}

<style>
  .line-dot {
    animation: pulse 1.6s var(--ease) infinite;
  }
  @keyframes pulse {
    0%,
    100% {
      opacity: 1;
      box-shadow: 0 0 0 0 color-mix(in srgb, var(--state-working) 35%, transparent);
    }
    50% {
      opacity: 0.5;
      box-shadow: 0 0 0 4px color-mix(in srgb, var(--state-working) 0%, transparent);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .line-dot {
      animation: none;
    }
  }
</style>
