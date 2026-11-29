<script lang="ts">
  // What the running turn does now, where its last stretch of work stands, then the turn's clock and
  // what the model wrote in it so far, as the CLI's own spinner says it ("Thinking 0:12 · ↓ 1.2k
  // tokens"); a retry says its own seconds instead ("Retrying in 4s"). Opened, its steps say what runs
  // and the line says "Working". The clock only redraws the seconds; it writes nothing anywhere.
  import { fullText, Pressable, Spinner, Tip } from '$lib/components/ui';
  import { ChevronDown, ChevronRight } from '$lib/components/ui/icons';
  import { ticking } from '$lib/agents/clock.svelte';
  import { formatSpan } from '$lib/chat/format';
  import { liveWords, type LiveState } from '$lib/chat/live';
  import { kTokens1 } from '$lib/usage/tokens';
  import type { SubagentItem, ToolItem } from '$lib/chat/timeline.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import VisibleText from '../../cards/VisibleText.svelte';
  import MoveToBackground from './MoveToBackground.svelte';

  interface Props {
    session: LiveSession | undefined;
    live: LiveState;
    cwd: string | null;
    open: boolean;
    opens: boolean;
    /** When the turn began; null: no clock. */
    since?: number | null;
    /** What the model wrote in the turn so far (`ChatTimeline.output`); 0: nothing to say. */
    tokens?: number;
    /** The call that can go to the background. */
    movable: ToolItem | SubagentItem | null;
    /** What it says in place of the state's own words (an agent's line in the Agents panel). */
    word?: string;
    onToggle: () => void;
  }

  let {
    session,
    live,
    cwd,
    open,
    opens,
    since = null,
    tokens = 0,
    movable,
    word,
    onToggle,
  }: Props = $props();
  const t = i18n.t;

  const clock = ticking(() => since !== null || live.kind === 'retrying');
  /** What the opened steps say themselves: a call, a page, a thought, work. */
  let shown = $derived(open && ['call', 'page', 'thinking', 'working'].includes(live.kind));
  let words = $derived(
    word !== undefined
      ? { word, target: '', title: '' }
      : shown
        ? { word: t('live.working'), target: '', title: '' }
        : liveWords(live, clock.now, t, cwd),
  );
  let time = $derived(since === null || live.kind === 'retrying' ? '' : formatSpan(clock.now - since));
  let wrote = $derived(
    tokens > 0 && live.kind !== 'retrying' ? t('work.tokens', { tokens: kTokens1(tokens) }) : '',
  );
</script>

{#snippet says()}
  <span class="grid size-4 shrink-0 place-items-center"><Spinner /></span>
  <!-- The whole path or command where the line shows a part of it. -->
  <Tip text={words.title !== words.target ? words.title : ''}>
    {#snippet children({ props })}
      <span {...props} class="min-w-0 truncate" use:fullText>
        {words.word}
        {#if words.target}<VisibleText text={words.target} />{/if}
      </span>
    {/snippet}
  </Tip>
  {#if time || wrote}
    <span class="shrink-0 text-faint tabular-nums">
      {#if time}<span data-live-clock>{time}</span>{/if}
      {#if time && wrote}<span aria-hidden="true">·</span>{/if}
      {#if wrote}<span data-live-tokens>{wrote}</span>{/if}
    </span>
  {/if}
{/snippet}

<div class="flex min-h-[26px] items-center gap-3" data-live={live.kind}>
  {#if opens}
    <Pressable
      class="flex min-h-[26px] min-w-0 flex-1 items-center gap-[9px] rounded-sm text-left text-muted over:text-fg"
      aria-expanded={open}
      onclick={onToggle}
      data-measure="work-line"
    >
      {@render says()}
      {#if open}<ChevronDown size={14} class="shrink-0" />{:else}<ChevronRight
          size={14}
          class="shrink-0"
        />{/if}
    </Pressable>
  {:else}
    <p class="flex min-h-[26px] min-w-0 flex-1 items-center gap-[9px] text-muted">{@render says()}</p>
  {/if}
  {#if session && movable?.kind === 'tool'}<MoveToBackground {session} call={movable} />{/if}
</div>
