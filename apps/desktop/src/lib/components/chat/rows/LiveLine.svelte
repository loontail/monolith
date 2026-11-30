<script lang="ts">
  // What the running turn does where no message of it says so (the process starts, a retry, the
  // context compacts, the model was asked and has not answered yet), then the turn's clock and what
  // the model wrote in it so far ("Working 0:12 · 1.2k tokens"); a retry says its own seconds instead
  // ("Retrying in 4s"). A thought that streams and a call that runs say it themselves, in their own
  // message and window. The clock only redraws the seconds; it writes nothing anywhere.
  import { fullText, Spinner, Tip } from '$lib/components/ui';
  import { ticking } from '$lib/agents/clock.svelte';
  import { formatSpan } from '$lib/chat/format';
  import { liveWords, type LiveState } from '$lib/chat/live';
  import { kTokens1 } from '$lib/usage/tokens';
  import { i18n } from '$lib/i18n/index.svelte';
  import VisibleText from '../../cards/VisibleText.svelte';

  interface Props {
    live: LiveState;
    cwd: string | null;
    /** When the turn began; null: no clock. */
    since?: number | null;
    /** What the model wrote in the turn so far (`ChatTimeline.output`); 0: nothing to say. */
    tokens?: number;
    /** What it says in place of the state's own words (an agent's line in the Agents panel). */
    word?: string;
  }

  let { live, cwd, since = null, tokens = 0, word }: Props = $props();
  const t = i18n.t;

  const clock = ticking(() => since !== null || live.kind === 'retrying');
  let words = $derived(
    word !== undefined ? { word, target: '', title: '' } : liveWords(live, clock.now, t, cwd),
  );
  let time = $derived(since === null || live.kind === 'retrying' ? '' : formatSpan(clock.now - since));
  let wrote = $derived(
    tokens > 0 && live.kind !== 'retrying' ? t('work.tokens', { tokens: kTokens1(tokens) }) : '',
  );
</script>

<p
  class="flex min-h-[26px] min-w-0 items-center gap-[9px] text-muted"
  data-live={live.kind}
  data-measure="work-line"
>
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
</p>
