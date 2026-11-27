<script lang="ts">
  // What the running turn does now, where its last stretch of work stands: opened, the steps so far.
  // The clock only redraws the seconds until a retry.
  import { fullText, Pressable, Spinner, Tip } from '$lib/components/ui';
  import { ChevronDown, ChevronRight } from '$lib/components/ui/icons';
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
    /** The call that can go to the background. */
    movable: ToolItem | SubagentItem | null;
    onToggle: () => void;
  }

  let { session, live, cwd, open, opens, movable, onToggle }: Props = $props();
  const t = i18n.t;

  let now = $state(Date.now());
  $effect(() => {
    if (live.kind !== 'retrying') return;
    now = Date.now();
    const timer = setInterval(() => (now = Date.now()), 1000);
    return () => clearInterval(timer);
  });
  let words = $derived(liveWords(live, now, t, cwd));
</script>

{#snippet says()}
  <span class="grid size-[15px] shrink-0 place-items-center"><Spinner /></span>
  <!-- The whole path or command where the line shows a part of it. -->
  <Tip text={words.title !== words.target ? words.title : ''}>
    {#snippet children({ props })}
      <span {...props} class="min-w-0 truncate" use:fullText>
        {words.word}
        {#if words.target}<VisibleText text={words.target} />{/if}
      </span>
    {/snippet}
  </Tip>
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
