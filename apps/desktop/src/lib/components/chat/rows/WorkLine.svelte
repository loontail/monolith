<script lang="ts">
  // A stretch of work as one line ("Worked"), opened on a click; a turn the CLI began by itself says
  // why ("Continued after Trace how a session starts finished", "Ran on schedule"). The last line of
  // a finished turn says what the turn took: its time and what the model wrote, as the CLI counts it
  // ("Worked 1m 34s · ↓ 6k tokens"), also folded; its tooltip has all that the turn's responses used.
  import { Pressable, Tip } from '$lib/components/ui';
  import { Check, ChevronDown, ChevronRight } from '$lib/components/ui/icons';
  import { formatTook } from '$lib/chat/format';
  import type { Spent, WorkWord } from '$lib/chat/turns';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import { kTokens1 } from '$lib/usage/tokens';

  interface Props {
    word: WorkWord;
    open: boolean;
    /** There is something to open. */
    opens: boolean;
    spent?: Spent | null;
    onToggle: () => void;
  }

  let { word, open, opens, spent = null, onToggle }: Props = $props();
  const t = i18n.t;

  /** The task whose end began the turn (by its run), in whichever chat knows it. */
  function taskName(runId: string | null): string | null {
    if (runId === null) return null;
    for (const session of sessions.live.values())
      for (const task of session.parts.activity.tasks.values())
        if (task.runId === runId) return task.title || task.workflowName || task.subagentType;
    return null;
  }

  let says = $derived.by(() => {
    if (word === 'worked') return t('work.worked');
    if (word === 'thought') return t('work.thought');
    if (['wakeup', 'cron', 'scheduled-trigger'].includes(word.origin.kind)) return t('work.ran');
    const name = word.origin.kind === 'task-notification' ? taskName(word.origin.runId) : null;
    return name ? t('work.continuedAfter', { name }) : t('work.continued');
  });

  // No cost: what a subscription bills is not an API price.
  let meta = $derived.by(() => {
    if (!spent) return '';
    const output = spent.usage.output;
    return [formatTook(spent.durationMs), output > 0 ? t('work.tokens', { tokens: kTokens1(output) }) : '']
      .filter(Boolean)
      .join(' · ');
  });
  /** Everything the turn's responses used: what they wrote, then what they read. */
  let used = $derived.by(() => {
    const u = spent?.usage;
    if (!u || u.input + u.output + u.cacheRead + u.cacheWrite <= 0) return '';
    const output = kTokens1(u.output);
    return [
      u.thinking > 0
        ? t('work.spent.outputThinking', { output, thinking: kTokens1(u.thinking) })
        : t('work.spent.output', { output }),
      t('work.spent.input', {
        input: kTokens1(u.input),
        cacheWrite: kTokens1(u.cacheWrite),
        cacheRead: kTokens1(u.cacheRead),
      }),
    ].join('\n');
  });
</script>

{#snippet words()}
  <Check size={16} class="shrink-0" />
  <span class="min-w-0 truncate">{says}</span>
  {#if meta}
    <Tip text={used} lines>
      {#snippet children({ props })}
        <span {...props} class="shrink-0 text-faint tabular-nums" data-work-spent>{meta}</span>
      {/snippet}
    </Tip>
  {/if}
{/snippet}

{#if opens}
  <Pressable
    class="flex min-h-[26px] w-full items-center gap-[9px] rounded-sm text-left text-muted over:text-fg"
    aria-expanded={open}
    onclick={onToggle}
    data-work
    data-measure="work-line"
  >
    {@render words()}
    {#if open}<ChevronDown size={14} class="shrink-0" />{:else}<ChevronRight
        size={14}
        class="shrink-0"
      />{/if}
  </Pressable>
{:else}
  <p class="flex min-h-[26px] items-center gap-[9px] text-muted" data-work data-measure="work-line">
    {@render words()}
  </p>
{/if}
