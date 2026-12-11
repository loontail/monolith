<script lang="ts">
  // A calendar of the app's own: months side by side, each the grid of its weeks. It draws a range
  // of days: its ends filled, the days between on a band, rounded where a week or the month ends;
  // today ringed; the days after `last` off; the days `faint` names paler. A click, or Enter or
  // Space, hands a day to `onpick`; while `anchor` waits for the second end, the days from it to
  // the one under the pointer or the keys are on a lighter band and that end is dashed. ‹ and › move
  // a month (not before `first`, not past today's); a month's title opens the months of its year,
  // whose title opens the years. One day of the grid is in the order of Tab: there the arrows go a
  // day and a week, PageUp and PageDown a month, with Shift a year, Home and End to the week's ends.
  // In the months and the years the arrows move, Enter picks, Esc goes back to the days.
  import { tick } from 'svelte';
  import { dayOf, daysIn, monthOf, monthsAfter, monthsBetween } from './base/days';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from './base/utils';
  import { dayByKey, placeOf, weekdays, weeksOf, WEEK_STARTS } from './calendar';
  import IconButton from './IconButton.svelte';
  import { ChevronDown, ChevronLeft, ChevronRight } from './icons';
  import Pressable from './Pressable.svelte';
  import type { CalendarProps } from './types';

  let {
    months = 1,
    shown = $bindable(monthOf(Date.now())),
    from = null,
    to = null,
    anchor = null,
    last,
    first = null,
    faint,
    faintMonth,
    dayWords,
    weekStart = WEEK_STARTS,
    label,
    onpick,
    onpreview,
    class: className,
  }: CalendarProps = $props();
  const t = i18n.t;

  const monthTitle = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
  const monthShort = new Intl.DateTimeFormat(undefined, { month: 'short' });
  const fullDate = new Intl.DateTimeFormat(undefined, {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  /** Months and years a row of their grids holds, and the places of the twelve. */
  const ACROSS = 4;
  const TWELVE = Array.from({ length: 12 }, (_, i) => i);

  let root = $state<HTMLElement | null>(null);
  let view = $state<'days' | 'months' | 'years'>('days');
  /** Which month's title opened the months: the month picked there takes its place. */
  let opener = $state(0);
  /** The year whose months show, and the first of the years that show. */
  let year = $state(0);
  let page = $state(0);
  /** The month or the year in the order of Tab, by its place in the grid. */
  let cell = $state(0);
  /** The day under the pointer, and the one the keys went to. */
  let hover = $state<number | null>(null);
  let keyed = $state<number | null>(null);
  /** The day that had the focus last. */
  let wanted = $state<number | null>(null);

  let today = $derived(dayOf(last));
  let lastMonth = $derived(monthOf(last));
  let firstMonth = $derived(first === null ? null : monthOf(first));
  let lastYear = $derived(new Date(last).getFullYear());
  let firstYear = $derived(firstMonth === null ? lastYear - 99 : new Date(firstMonth).getFullYear());
  let start = $derived(monthOf(shown));
  let showing = $derived(Array.from({ length: months }, (_, i) => monthsAfter(start, i)));
  /** The first day after the months in sight. */
  let end = $derived(monthsAfter(start, months));
  let names = $derived(weekdays(weekStart));
  let rows = $derived(Math.max(...showing.map((m) => weeksOf(m, weekStart).length)));
  /** How high the days stand: the months and the years keep it. */
  let high = $derived(30 + 2 + 22 + rows * 32 + (rows - 1) * 2);
  let canBack = $derived(firstMonth === null || start > firstMonth);
  let canOn = $derived(monthsAfter(start, months - 1) < lastMonth);

  let preview = $derived(anchor === null ? null : (hover ?? keyed));
  /** The range as it is drawn: the one being picked, or the one given. */
  let drawn = $derived.by(() => {
    if (anchor === null) return { from, to, lighter: false };
    const other = preview ?? anchor;
    return { from: Math.min(anchor, other), to: Math.max(anchor, other), lighter: other !== anchor };
  });
  /** The day in the order of Tab: where the focus was, else an end, else today; in sight. */
  let active = $derived.by(() => {
    const seen = (d: number | null): d is number => d !== null && d >= start && d < end && d <= today;
    for (const d of [wanted, anchor, to, from, today]) if (seen(d)) return d;
    return start;
  });

  $effect(() => {
    onpreview?.(preview === anchor ? null : preview);
  });

  function move(by: number) {
    shown = monthsAfter(start, by);
  }

  /** The day a key may go to: not after today, not before the first month. */
  function within(day: number): number {
    const d = Math.min(dayOf(day), today);
    return firstMonth === null ? d : Math.max(d, firstMonth);
  }

  /**
   * The focus to `day`. Where it is not in sight the months move with it, a day of the second month
   * staying in the second; never past today's month, nor before the first.
   */
  async function go(day: number, keys = true) {
    const d = within(day);
    if (d < start || d >= end) {
      const at = Math.min(Math.max(monthsBetween(start, wanted ?? start), 0), months - 1);
      let s = Math.min(monthsAfter(monthOf(d), -at), monthsAfter(lastMonth, 1 - months));
      if (firstMonth !== null) s = Math.max(s, Math.min(firstMonth, monthOf(d)));
      shown = s;
    }
    wanted = d;
    if (keys) keyed = d;
    view = 'days';
    await tick();
    root?.querySelector<HTMLElement>(`[data-day="${d}"]`)?.focus();
  }

  /** The focus into the days: to `day`, or to the one in the order of Tab. */
  export function focusDay(day?: number | null): void {
    void go(day ?? active);
  }

  function dayKey(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const at = Number((event.target as HTMLElement).dataset.day ?? active);
    if (event.key === 'Enter' || event.key === ' ') {
      // The day the keys are at is an end; the button's own click does not come as well.
      event.preventDefault();
      if (at <= today) {
        wanted = at;
        onpick(at, true);
      }
      return;
    }
    const next = dayByKey(at, event.key, event.shiftKey, weekStart);
    if (next === null) return;
    event.preventDefault();
    void go(next);
  }

  function pick(day: number, event: MouseEvent) {
    wanted = day;
    onpick(day, event.detail === 0);
  }

  function left(event: FocusEvent) {
    if (!(event.relatedTarget instanceof Node && root?.contains(event.relatedTarget))) keyed = null;
  }

  // ---- The months and the years ----

  /** The first of the twelve years in sight with `y`, this year the last of the latest. */
  const pageOf = (y: number) => lastYear - 11 - Math.floor((lastYear - y) / 12) * 12;

  async function focusCell() {
    await tick();
    root?.querySelector<HTMLElement>(`[data-calendar-cell="${cell}"]`)?.focus();
  }

  function openMonths(i: number) {
    const month = showing[i] ?? start;
    opener = i;
    year = new Date(month).getFullYear();
    cell = new Date(month).getMonth();
    view = 'months';
    void focusCell();
  }

  function openYears() {
    page = pageOf(year);
    cell = year - page;
    view = 'years';
    void focusCell();
  }

  function pickMonth(i: number) {
    const month = monthAt(i);
    const s = monthsAfter(month, -opener);
    shown = monthsAfter(s, months - 1) > lastMonth ? monthsAfter(lastMonth, 1 - months) : s;
    void go(month === lastMonth ? today : month, false);
  }

  /** The months of `y`, the focus on this month in this year, else on its first that can be picked. */
  function monthsOf(y: number) {
    year = y;
    cell = y === lastYear ? new Date(last).getMonth() : (TWELVE.find((i) => !monthOff(i)) ?? 0);
    view = 'months';
    void focusCell();
  }

  /** A month of `year` (by its place): off after today's and before the first. */
  const monthAt = (i: number) => new Date(year, i, 1).getTime();
  const monthOff = (i: number) => monthAt(i) > lastMonth || (firstMonth !== null && monthAt(i) < firstMonth);
  const yearOff = (y: number) => y > lastYear || y < firstYear;

  /** Some day from `a` to `b` is in the range drawn. */
  function holds(a: number, b: number): boolean {
    if (drawn.from === null && drawn.to === null) return false;
    const lo = drawn.from ?? -Infinity;
    const hi = Math.min(drawn.to ?? today, today);
    return lo <= b && hi >= a;
  }

  function cellKey(event: KeyboardEvent, off: (i: number) => boolean) {
    if (event.key === 'Escape') {
      // Back a step: the popover it may stand in stays.
      event.preventDefault();
      event.stopPropagation();
      if (view === 'years') monthsOf(year);
      else void go(active, false);
      return;
    }
    const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -ACROSS, ArrowDown: ACROSS }[event.key];
    if (by === undefined) return;
    event.preventDefault();
    const next = cell + by;
    if (next < 0 || next > 11 || off(next)) return;
    cell = next;
    void focusCell();
  }
</script>

{#snippet arrow(back: boolean, words: string, can: boolean, act: () => void)}
  <IconButton
    label={words}
    icon={back ? ChevronLeft : ChevronRight}
    size="sm"
    tabindex={-1}
    disabled={!can}
    onclick={act}
    data-calendar-move={back ? 'back' : 'on'}
  />
{/snippet}

{#snippet title(text: string, words: string, open: () => void)}
  <Pressable
    tabindex={-1}
    class="inline-flex h-control-sm items-center gap-1 rounded-sm px-1.5 text-row font-semibold whitespace-nowrap over:bg-hover"
    aria-label={words}
    onclick={open}
    data-calendar-title
  >
    {text}<ChevronDown size={12} class="text-muted" />
  </Pressable>
{/snippet}

<div
  bind:this={root}
  class={cn('select-none', className)}
  role="group"
  aria-label={label}
  onfocusout={left}
  data-calendar
>
  {#if view === 'days'}
    <div class="flex gap-section">
      {#each showing as month, i (month)}
        <div class="w-calendar" data-calendar-month={monthTitle.format(month)}>
          <div class="mb-0.5 flex h-row items-center gap-0.5">
            {#if i === 0}
              {@render arrow(true, t('ui.calendar.previousMonth'), canBack, () => move(-1))}
            {:else}
              <span class="size-control-sm shrink-0"></span>
            {/if}
            <span class="flex-1"></span>
            {@render title(
              monthTitle.format(month),
              t('ui.calendar.chooseMonth', { year: new Date(month).getFullYear() }),
              () => openMonths(i),
            )}
            <span class="flex-1"></span>
            {#if i === months - 1}
              {@render arrow(false, t('ui.calendar.nextMonth'), canOn, () => move(1))}
            {:else}
              <span class="size-control-sm shrink-0"></span>
            {/if}
          </div>
          <!-- svelte-ignore a11y_interactive_supports_focus (its days take the focus) -->
          <div
            role="grid"
            aria-label={monthTitle.format(month)}
            onkeydown={dayKey}
            onpointerleave={() => (hover = null)}
          >
            <div
              role="row"
              class="grid h-row-label grid-cols-7 items-center text-center text-caption text-muted"
            >
              {#each names as name (name.long)}
                <span role="columnheader" aria-label={name.long}>{name.short}</span>
              {/each}
            </div>
            {#each weeksOf(month, weekStart) as week, w (w)}
              <div role="row" class="grid grid-cols-7 [&+&]:mt-0.5">
                {#each week as day, col (col)}
                  {#if day === null}
                    <span role="gridcell" class="h-8"></span>
                  {:else}
                    {@const place = placeOf(day, drawn.from, drawn.to, today)}
                    {@const date = new Date(day).getDate()}
                    {@const edge = place === 'from' || place === 'to' || place === 'one'}
                    {@const dashed = drawn.lighter && edge && day === preview}
                    {@const words = dayWords?.(day) ?? ''}
                    <span
                      role="gridcell"
                      aria-selected={place !== null}
                      class={[
                        'cell',
                        place,
                        drawn.lighter && 'lighter',
                        (col === 0 || date === 1) && 'start',
                        (col === 6 || date === daysIn(day)) && 'end',
                      ]}
                    >
                      <Pressable
                        tabindex={day === active ? 0 : -1}
                        disabled={day > today}
                        class={cn(
                          'num',
                          faint?.(day) && 'faint',
                          day === today && 'today',
                          edge && !dashed && 'edge',
                          dashed && 'dashed',
                        )}
                        aria-label={words === '' ? fullDate.format(day) : `${fullDate.format(day)}, ${words}`}
                        aria-current={day === today ? 'date' : undefined}
                        onclick={(e: MouseEvent) => pick(day, e)}
                        onfocus={() => (wanted = day)}
                        onpointerenter={() => (hover = day > today ? null : day)}
                        data-day={day}
                      >
                        {date}
                      </Pressable>
                    </span>
                  {/if}
                {/each}
              </div>
            {/each}
          </div>
        </div>
      {/each}
    </div>
  {:else if view === 'months'}
    <div style:min-height="{high}px" data-calendar-months={year}>
      <div class="mb-0.5 flex h-row items-center gap-0.5">
        {@render title(String(year), t('ui.calendar.chooseYear'), openYears)}
        <span class="flex-1"></span>
        {@render arrow(true, t('ui.calendar.previousYear'), year > firstYear, () => year--)}
        {@render arrow(false, t('ui.calendar.nextYear'), year < lastYear, () => year++)}
      </div>
      <div class="grid grid-cols-4 gap-1 pt-1" role="group" aria-label={String(year)}>
        {#each TWELVE as i (i)}
          {@const month = monthAt(i)}
          <Pressable
            tabindex={cell === i ? 0 : -1}
            disabled={monthOff(i)}
            class={cn(
              'pick',
              month === lastMonth && 'now',
              holds(month, monthsAfter(month, 1) - 1) && 'in',
              faintMonth?.(month) && 'faint',
            )}
            aria-label={monthTitle.format(month)}
            onclick={() => pickMonth(i)}
            onkeydown={(e: KeyboardEvent) => cellKey(e, monthOff)}
            data-calendar-cell={i}
          >
            {monthShort.format(month)}
          </Pressable>
        {/each}
      </div>
    </div>
  {:else}
    <div style:min-height="{high}px" data-calendar-years={page}>
      <div class="mb-0.5 flex h-row items-center gap-0.5">
        <span class="inline-flex h-control-sm items-center px-1.5 text-row font-semibold whitespace-nowrap">
          {t('ui.calendar.years', { from: page, to: page + 11 })}
        </span>
        <span class="flex-1"></span>
        {@render arrow(true, t('ui.calendar.earlierYears'), page > firstYear, () => (page -= 12))}
        {@render arrow(false, t('ui.calendar.laterYears'), page + 11 < lastYear, () => (page += 12))}
      </div>
      <div class="grid grid-cols-4 gap-1 pt-1" role="group" aria-label={t('ui.calendar.chooseYear')}>
        {#each TWELVE as i (i)}
          {@const y = page + i}
          <Pressable
            tabindex={cell === i ? 0 : -1}
            disabled={yearOff(y)}
            class={cn(
              'pick',
              y === lastYear && 'now',
              holds(new Date(y, 0, 1).getTime(), new Date(y + 1, 0, 1).getTime() - 1) && 'in',
            )}
            onclick={() => monthsOf(y)}
            onkeydown={(e: KeyboardEvent) => cellKey(e, (n) => yearOff(page + n))}
            data-calendar-cell={i}
          >
            {y}
          </Pressable>
        {/each}
      </div>
    </div>
  {/if}
</div>

<style>
  /* A day's place: the band of a range runs behind it, from the middle of an end. */
  .cell {
    position: relative;
    display: flex;
    height: calc(var(--spacing) * 8);
    align-items: center;
    justify-content: center;
  }
  /* Before its second end is picked the band is a preview, about half as strong. */
  .cell.lighter::before {
    opacity: 0.55;
  }
  .cell::before {
    position: absolute;
    inset: 1px 0;
    content: '';
  }
  .cell:is(.in, .from, .to)::before {
    background: var(--selected);
  }
  .cell.from::before {
    left: 50%;
  }
  .cell.to::before {
    right: 50%;
  }
  .cell.start:is(.in, .to)::before {
    border-start-start-radius: var(--radius-sm);
    border-end-start-radius: var(--radius-sm);
  }
  .cell.end:is(.in, .from)::before {
    border-start-end-radius: var(--radius-sm);
    border-end-end-radius: var(--radius-sm);
  }
  .cell.from.end::before,
  .cell.to.start::before {
    display: none;
  }
  .cell :global(.num) {
    position: relative;
    display: grid;
    width: var(--space-control);
    height: var(--space-control);
    place-items: center;
    border-radius: var(--radius-sm);
    font-size: var(--fs-row);
    font-variant-numeric: tabular-nums;
  }
  .cell :global(.num:hover:not(:disabled)) {
    background: var(--hover);
  }
  .cell :global(.num.faint:not(:disabled)) {
    color: var(--fg-faint);
  }
  .cell :global(.num.today) {
    font-weight: var(--weight-semibold);
    box-shadow: inset 0 0 0 1px var(--fg-faint);
  }
  .cell :global(.num.edge),
  .cell :global(.num.edge:hover) {
    background: var(--primary);
    color: var(--on-primary);
    font-weight: var(--weight-semibold);
    box-shadow: none;
  }
  /* The end the pointer or the keys are at, before it is picked. */
  .cell :global(.num.dashed) {
    background: var(--hover);
    outline: 1px dashed var(--focus);
    outline-offset: -1px;
  }
  /* A month or a year to pick. */
  [data-calendar] :global(.pick) {
    display: grid;
    height: calc(var(--spacing) * 11);
    place-items: center;
    border-radius: var(--radius-sm);
    font-size: var(--fs-row);
  }
  [data-calendar] :global(.pick:hover:not(:disabled)) {
    background: var(--hover);
  }
  [data-calendar] :global(.pick.in) {
    background: var(--selected);
  }
  [data-calendar] :global(.pick.faint:not(:disabled)) {
    color: var(--fg-faint);
  }
  [data-calendar] :global(.pick.now) {
    font-weight: var(--weight-semibold);
    box-shadow: inset 0 0 0 1px var(--fg-faint);
  }
  @media (forced-colors: active) {
    .cell:is(.in, .from, .to)::before {
      background: Highlight;
      forced-color-adjust: none;
    }
    .cell :global(.num.edge),
    .cell.in :global(.num) {
      background: Highlight;
      color: HighlightText;
      forced-color-adjust: none;
    }
  }
</style>
