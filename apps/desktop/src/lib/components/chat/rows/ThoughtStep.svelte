<script lang="ts">
  // A thought on the line of opened work: its text set as an answer's is, quieter, with the sign of a
  // thought beside its first line; how long it took and the CLI's estimate of its tokens ("6s · ≈41
  // tokens"), both growing while it streams, then Copy: they show under the pointer and while the
  // keys are on it or on Copy, over its last line at its end, whose words fade out before them where
  // they reach that far; at rest they take no room and are clipped away (the turn's line says what
  // the turn took), so the thought never grows and nothing under it moves as the pointer passes. A
  // link in its text that has the keys keeps its line whole. Its sign stays while it streams (the
  // turn's line has the spinner, the text its pulse at its end). Without words (summaries off, or
  // redacted) it is one quiet row that says so, with the same facts over its end, likewise under the
  // pointer. An agent's thought (its page in the Agents panel) comes whole and untimed: it says when
  // it came, from the agent's start, and an estimate of its words instead.
  import { CutText, FADE_PX, fadeUnder } from '@monolith/design-system';
  import { Brain } from '@monolith/design-system/icons';
  import Markdown from '$lib/components/markdown/Markdown.svelte';
  import { ticking } from '$lib/agents/clock.svelte';
  import { formatSpan, formatTook } from '$lib/chat/format';
  import { thoughtTokens } from '$lib/chat/messages';
  import type { ThinkingItem } from '$lib/chat/timeline.svelte';
  import { verbKey } from '$lib/chat/tools';
  import { i18n } from '$lib/i18n/index.svelte';
  import { shortTokens } from '$lib/usage/tokens';
  import MessageFoot from './MessageFoot.svelte';
  import StepLine from './StepLine.svelte';

  interface Props {
    item: ThinkingItem;
    first: boolean;
    last: boolean;
    /** An agent's thought: when the agent started (its time is said from there). */
    agentStart?: number | null;
  }

  let { item, first, last, agentStart }: Props = $props();
  const t = i18n.t;

  let streaming = $derived(item.streaming);
  const clock = ticking(() => item.streaming);
  let tokens = $derived(thoughtTokens(item));
  let meta = $derived.by(() => {
    const said = tokens === null ? '' : t('work.tokensAbout', { tokens: shortTokens(tokens) });
    const took = streaming
      ? formatSpan(clock.now - item.startedAt)
      : formatTook(item.endedAt === null ? null : item.endedAt - item.startedAt);
    // An agent's: when it came, from the agent's start.
    const at =
      agentStart === undefined || agentStart === null
        ? ''
        : formatSpan(Math.max(0, item.startedAt - agentStart));
    return [took, said, at].filter(Boolean).join(' · ');
  });

  /** How wide its facts and Copy stand over its last line, px (`MessageFoot`'s `over`). */
  let over = $state(0);
  /**
   * Its last block while the facts stand over its last line (under the pointer, with the keys on the
   * thought itself or in its foot, on a touch screen): that line's words fade out before them, unless
   * they end before the fade starts (`data-over-clear`): then they stay as sharp as at rest. Not
   * while the keys are on a link in its text: the foot does not show then, and the link and its ring
   * stay whole. Its own focus ring is not faded: it is drawn round the thought, outside what fades.
   */
  const FADE = [
    '[--over-h:calc(var(--fs-base)*1.5)]',
    'not-data-over-clear:group-hover/message:*:last:fade-under',
    'not-data-over-clear:keys:group-has-[[data-message]:focus]/message:*:last:fade-under',
    'not-data-over-clear:keys:group-has-[[data-message-foot]:focus-within]/message:*:last:fade-under',
    'pointer-coarse:*:last:fade-under',
  ].join(' ');
  /** Whether its last line's words end before that fade, as the pointer or the keys come. */
  const fades = fadeUnder((group) => {
    const mark = group.querySelector<HTMLElement>('[data-thought-text] > .md');
    const last = mark?.lastElementChild;
    const foot = group.querySelector('[data-message-foot]');
    if (!mark || !last || !foot) return null;
    const block = last.getBoundingClientRect();
    // The foot is as wide as it stands over the line (`--over`) and as high as the line.
    const { width, height } = foot.getBoundingClientRect();
    return {
      mark,
      words: last,
      limit: block.right - width - FADE_PX,
      below: block.bottom - height,
      over: foot,
    };
  });
  /** A thought without words: its row's words while its facts stand over their end. */
  const ROW_FADE = 'not-data-over-clear:group-hover/step:fade-under pointer-coarse:fade-under';
  const rowFades = fadeUnder((row) => {
    const mark = row.querySelector<HTMLElement>('[data-thought-words]');
    return mark && { mark, limit: mark.getBoundingClientRect().right - FADE_PX };
  });
</script>

<StepLine {first} {last}>
  {#if item.readable}
    <div
      class="group/message flex gap-icon pt-[calc((var(--space-row)-1lh)/2)]"
      data-message-group
      data-thought={streaming ? 'live' : 'done'}
      {@attach fades}
    >
      <span class="mt-0.5 grid size-4 shrink-0 place-items-center text-faint" data-step-sign>
        <Brain size={16} />
      </span>
      <div class="min-w-0 flex-1">
        <!-- Alt+Up and Alt+Down reach it as they reach a message. -->
        <div tabindex="-1" data-message data-thought-text style:--over="{over}px">
          <Markdown blocks={item.blocks} {streaming} class="md-muted {FADE}" />
        </div>
        <MessageFoot
          {meta}
          live={streaming}
          copy={() => item.text}
          copyLabel={t('work.copyThought')}
          compact
          quiet
          bind:over
        />
      </div>
    </div>
  {:else}
    <div
      class="group/step flex min-h-row min-w-0 items-center gap-icon text-row whitespace-nowrap"
      data-thought={streaming ? 'live' : 'done'}
      {@attach rowFades}
    >
      <span class="grid size-4 shrink-0 place-items-center text-faint" data-step-sign>
        <Brain size={16} />
      </span>
      <!-- The row's room: its words as wide as it is, and its facts over their end under the pointer
           (`@container`: the words' width is the room's, 100cqw, not their cell's). -->
      <span class="@container grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center">
        <span class="col-start-1 row-start-1 flex min-w-0 {ROW_FADE}" data-thought-words>
          <span class="flex w-[100cqw] shrink-0 items-center gap-2.5">
            <span class={['shrink-0 text-faint', streaming && 'shimmer']}>
              {t(verbKey('think', streaming))}
            </span>
            {#if !streaming}<CutText text={t('work.thoughtHidden')} class="text-faint" />{/if}
            <span class="min-w-1.5 flex-1"></span>
          </span>
        </span>
        {#if meta}
          <!-- Clipped away until the pointer comes (a touch screen shows it). -->
          <span
            class="col-start-2 row-start-1 text-label text-faint tabular-nums [clip-path:inset(50%)] group-hover/step:[clip-path:none] pointer-coarse:[clip-path:none]"
            data-message-meta
          >
            {meta}
          </span>
        {/if}
      </span>
    </div>
  {/if}
</StepLine>
