<script lang="ts">
  // Context, Log: what happened to what the chat loaded, newest at the
  // bottom. It opens at the bottom and follows while it is near it; "Problems" keeps the lines that
  // need a look; Copy writes the shown lines. Long logs draw only the chunks on screen.
  import { CardList, Chips, CopyButton, EmptyState, LogRow } from '$lib/components/ui';
  import { day, logClock } from '$lib/context/format';
  import { asLine, isProblem, type LogItem } from '$lib/context/log';
  import { hookItems } from '$lib/context/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import PageHead from './PageHead.svelte';

  let {
    session,
    scroller,
    onback,
  }: { session: LiveSession; scroller: HTMLElement | null; onback: () => void } = $props();
  const t = i18n.t;
  /** From here on the rows are drawn in chunks the browser skips while they are off screen. */
  const VIRTUAL_FROM = 200;
  const CHUNK = 40;
  /** Within this of the bottom the log follows new lines. */
  const FOLLOW_PX = 24;

  type Filter = 'all' | 'problems';
  let filter = $state<Filter>('all');
  let part = $derived(session.parts.context);
  let namer = $derived(hookItems({ files: part.files, runs: part.hookRuns }, t).namer);
  // A new array for every added line (`SessionContext.log`), so the rows, Problems and Copy follow it.
  let all = $derived(part.log);
  let shown = $derived(filter === 'problems' ? all.filter(isProblem) : all);

  interface Line {
    item: LogItem;
    time: string;
    kind: string;
    text: string;
    /** The day, when it is not the one of the line before. */
    day: string | null;
  }
  let lines = $derived.by(() => {
    let last: string | null = null;
    return shown.map((item): Line => {
      const d = day(item.ts);
      const changed = last !== null && d !== last;
      last = d;
      return {
        item,
        time: logClock(item.ts),
        kind: t(`ctx.kind.${item.kind}`),
        text: item.text(t, namer),
        day: changed ? new Date(item.ts).toLocaleDateString(undefined, { dateStyle: 'medium' }) : null,
      };
    });
  });
  let chunks = $derived.by(() => {
    const out: Line[][] = [];
    for (let i = 0; i < lines.length; i += CHUNK) out.push(lines.slice(i, i + CHUNK));
    return out;
  });

  // Opens at the bottom; follows while within FOLLOW_PX of it. Both run on every change of the
  // lines, also at the cap, where a new line pushes the oldest out and the count stays.
  let mounted = false;
  let follow = true;
  $effect.pre(() => {
    void lines;
    if (!mounted || !scroller) return;
    follow = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= FOLLOW_PX;
  });
  $effect(() => {
    void lines;
    mounted = true;
    if (follow && scroller) scroller.scrollTop = scroller.scrollHeight;
  });

  /** What Copy writes: the lines shown. */
  const written = () => lines.map((l) => asLine(l.time, l.kind, l.text)).join('\n');
</script>

{#snippet line(l: Line)}
  {#if l.day}<div class="px-[13px] py-[7px] text-label text-muted" data-log-day>{l.day}</div>{/if}
  <LogRow time={l.time} kind={l.kind} text={l.text} tone={l.item.tone} data-log-row={l.item.kind} />
{/snippet}

<PageHead back={t('ctx.page.home')} {onback} title={t('ctx.page.log')} />

<!-- Sticky at the top of the panel once the head scrolled away: a band of the panel's colour over
     and 2 px under the chips covers the rows that pass below, and takes no room, so the chips stand
     18 px under the head and the card 18 px under the chips. -->
<div
  class="sticky -top-3.5 z-sticky -mx-3.5 -mt-3.5 -mb-0.5 surface-own px-3.5 pt-3.5 pb-0.5"
  data-log-filter
>
  <Chips
    label={t('ctx.log.label')}
    items={[
      { value: 'all', label: t('ctx.log.all') },
      { value: 'problems', label: t('ctx.log.problems') },
    ]}
    value={filter}
    onchange={(v: Filter) => (filter = v)}
  />
</div>

<CardList role="log" aria-live="off" aria-label={t('ctx.log.label')} data-group="log">
  {#if part.logDropped && filter === 'all'}
    <div class="px-[13px] py-[7px] text-label text-muted" data-log-dropped>{t('ctx.log.dropped')}</div>
  {/if}
  {#if lines.length === 0}
    <EmptyState scale="row" text={filter === 'problems' ? t('ctx.log.noProblems') : t('ctx.log.empty')} />
  {:else if lines.length <= VIRTUAL_FROM}
    {#each lines as l (l.item.key)}{@render line(l)}{/each}
  {:else}
    {#each chunks as chunk (chunk[0]?.item.key)}
      <div
        class="[content-visibility:auto] [contain-intrinsic-size:auto_1300px] [&>*+*]:border-t [&>*+*]:border-line"
        data-log-chunk
      >
        {#each chunk as l (l.item.key)}{@render line(l)}{/each}
      </div>
    {/each}
  {/if}
</CardList>

{#if lines.length > 0}
  <CopyButton text={written} words="ghost" size="sm" class="self-start" data-log-copy />
{/if}
