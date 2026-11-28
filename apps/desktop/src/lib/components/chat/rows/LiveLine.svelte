<script lang="ts">
  // What the running turn does now, where its last stretch of work stands, then the turn's clock
  // ("Running cargo test 0:52"); a retry says its own seconds instead ("Retrying in 4s"). Opened, its
  // steps say what runs and the line says "Working". The clock only redraws the seconds; it writes
  // nothing anywhere.
  import { fullText, Pressable, Spinner, Tip } from '$lib/components/ui';
  import { ChevronDown, ChevronRight } from '$lib/components/ui/icons';
  import { ticking } from '$lib/agents/clock.svelte';
  import { formatSpan } from '$lib/chat/format';
  import { liveWords, type LiveState } from '$lib/chat/live';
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
    /** The call that can go to the background. */
    movable: ToolItem | SubagentItem | null;
    onToggle: () => void;
  }

  let { session, live, cwd, open, opens, since = null, movable, onToggle }: Props = $props();
  const t = i18n.t;

  const clock = ticking(() => since !== null || live.kind === 'retrying');
  /** What the opened steps say themselves: a call, a page, a thought, work. */
  let shown = $derived(open && ['call', 'page', 'thinking', 'working'].includes(live.kind));
  let words = $derived(
    shown ? { word: t('live.working'), target: '', title: '' } : liveWords(live, clock.now, t, cwd),
  );
  let time = $derived(since === null || live.kind === 'retrying' ? '' : formatSpan(clock.now - since));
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
  {#if time}<span class="shrink-0 text-faint tabular-nums" data-live-clock>{time}</span>{/if}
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
