<script lang="ts">
  // The menu of Find's Date chip, in two halves. At the left the days: From and To, where a date can
  // be typed (nov 9, 11/9, 2026-11-09: the months jump to it, Enter sets it), over two months of the
  // calendar side by side, a day without commits paler. The field with the focus says which end a
  // day sets: From starts a range, which the next day ends; To moves the end. The filter changes
  // once a range has both ends, at once, without an Apply. At the right "Rolling": times that move
  // with today, each of which closes the menu, and its own Last [n] [days, weeks, months]. A rolling
  // time shows its days pale in the fields; a day picked or a date typed makes them fixed. Keys: the
  // focus starts in From, Enter there goes to To, ↓ goes into the days; Tab goes on to Rolling (↑ ↓
  // Enter) and to Last, whose number ↑ and ↓ change; Esc closes it.
  import { tick, untrack } from 'svelte';
  import { Calendar, Input, PickList, Pressable, Select } from '@monolith/design-system';
  import { Check } from '@monolith/design-system/icons';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { dayOf, monthOf, monthsAfter } from '@monolith/design-system/days';
  import {
    commitsInMonth,
    commitsOn,
    dayIn,
    daysOf,
    firstDay,
    MOST_LAST,
    rolling,
    type Span,
    type When,
  } from '$lib/git/find';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { fieldWords, spanUnit } from './words';

  let { repo, ondone }: { repo: RepoState; ondone: () => void } = $props();
  const t = i18n.t;
  const id = $props.id();
  const wrongId = `${id}-wrong`;

  type Edge = 'from' | 'to';
  type Preset = 'today' | 'yesterday' | '7' | '30' | 'year' | 'tag';

  const now = Date.now();
  const today = dayOf(now);
  const thisMonth = monthOf(now);
  const SPANS: readonly Span[] = ['days', 'weeks', 'months'];

  let find = $derived(repo.find);
  let when = $derived(find.conditions.when);
  /** The first and the last day of the time, a rolling one's as they are today. */
  let held = $derived(daysOf(when, now));
  let fixed = $derived(!rolling(when));
  let days = $derived(find.days);

  /** The end a day that is picked sets. */
  let edge = $state<Edge>('from');
  /** The first day of a range being picked, until its last. */
  let pending = $state<number | null>(null);
  /** The day under the pointer or the keys while the last one is wanted. */
  let preview = $state<number | null>(null);
  /** What is typed in a field until it is set; null: the field shows the time's day. */
  let typed = $state<{ from: string | null; to: string | null }>({ from: null, to: null });
  /** What is wrong with what was typed. */
  let wrong = $state<{ from: string; to: string }>({ from: '', to: '' });

  let fromField = $state<HTMLInputElement | null>(null);
  let toField = $state<HTMLInputElement | null>(null);
  let calendar = $state<{ focusDay: (day?: number | null) => void } | null>(null);

  /** The months in sight end with the one of the time's last day, or today's. */
  let shown = $state(untrack(() => monthsAfter(monthOf(Math.min(daysOf(when, now).to ?? today, today)), -1)));

  /** The tag made last. */
  let tag = $derived.by(() => {
    let last: { name: string; at: number } | null = null;
    for (const ref of repo.refs?.tags ?? [])
      if (ref.at != null && (!last || ref.at > last.at)) last = { name: ref.name, at: ref.at };
    return last;
  });

  let preset = $derived.by<Preset | 'last' | null>(() => {
    if (when.kind === 'last') {
      if (when.span === 'days' && (when.n === 7 || when.n === 30)) return when.n === 7 ? '7' : '30';
      return 'last';
    }
    return when.kind === 'any' || when.kind === 'range' ? null : when.kind;
  });

  // ---- The fields ----

  let fromValue = $derived(
    typed.from ??
      (pending !== null ? fieldWords(pending) : fixed && held.from !== null ? fieldWords(held.from) : ''),
  );
  let toValue = $derived(
    typed.to ?? (pending === null && fixed && held.to !== null ? fieldWords(held.to) : ''),
  );
  /** A rolling time's days stand pale where the fields are empty. */
  let fromHint = $derived(
    pending === null && !fixed && held.from !== null ? fieldWords(held.from) : t('git.find.pickFirst'),
  );
  let toHint = $derived.by(() => {
    if (pending !== null) return preview !== null ? fieldWords(preview) : t('git.find.pickLast');
    if (fixed || held.to === null) return t('git.find.pickLast');
    return held.to === today ? t('git.find.today') : fieldWords(held.to);
  });

  /** The first month in sight is `month`, as long as the second is not after this one. */
  function showFrom(month: number) {
    shown = monthsAfter(month, 1) > thisMonth ? monthsAfter(thisMonth, -1) : month;
  }

  /** A date that is typed: the months jump to it where it is not in sight. */
  function typing(side: Edge, text: string) {
    typed[side] = text;
    wrong[side] = '';
    const day = dayIn(text, now);
    if (day === null || day > today || (day >= shown && day < monthsAfter(shown, 2))) return;
    showFrom(side === 'from' ? monthOf(day) : monthsAfter(monthOf(day), -1));
  }

  function set(from: number | null, to: number | null) {
    pending = null;
    preview = null;
    find.set({ when: from === null && to === null ? { kind: 'any' } : { kind: 'range', from, to } });
  }

  /**
   * A day for one end. From: with a last day on or after it, that range at once; else it waits for
   * its last. To: the range from the first day there is to it, the two in their order.
   */
  function setEnd(side: Edge, day: number) {
    if (side === 'from') {
      const to = pending === null ? held.to : null;
      if (to !== null && to >= day) set(day, to);
      else pending = day;
      return;
    }
    const from = pending ?? held.from;
    if (from === null) set(null, day);
    else set(Math.min(from, day), Math.max(from, day));
  }

  /** What was typed in a field is set; false where it is no date to set. */
  function commit(side: Edge): boolean {
    const text = typed[side];
    if (text === null) return true;
    if (text.trim() === '') {
      typed[side] = null;
      // A fixed end that is emptied opens that side.
      if (fixed && held[side] !== null)
        set(side === 'from' ? null : held.from, side === 'to' ? null : held.to);
      if (side === 'from') pending = null;
      return true;
    }
    const day = dayIn(text, now);
    if (day === null || day > today) {
      wrong[side] = day === null ? t('git.find.notDate') : t('git.find.afterToday', { day: fieldWords(day) });
      return false;
    }
    typed[side] = null;
    setEnd(side, day);
    return true;
  }

  function fieldKey(side: Edge, event: KeyboardEvent) {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (commit(side) && side === 'from') toField?.focus();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      const text = typed[side];
      const day = text === null ? null : dayIn(text, now);
      calendar?.focusDay(
        (day !== null && day <= today ? day : null) ?? (side === 'from' ? (pending ?? held.from) : held.to),
      );
    }
  }

  /** A day of the calendar: the end the focus says. */
  function pick(day: number, keys: boolean) {
    typed = { from: null, to: null };
    wrong = { from: '', to: '' };
    if (edge === 'from') {
      pending = day;
      preview = null;
      edge = 'to';
      // The pointer's next day is the last; the keys stay in the days.
      if (!keys) toField?.focus();
      return;
    }
    setEnd('to', day);
    edge = 'from';
  }

  // The focus starts in From, also where the list of Rolling took it as it came.
  $effect(() => {
    void tick().then(() => fromField?.focus());
  });

  // ---- Rolling ----

  function choose(value: Preset) {
    let next: When;
    if (value === 'tag') {
      if (!tag) return;
      next = { kind: 'tag', name: tag.name, at: tag.at };
    } else if (value === '7' || value === '30') next = { kind: 'last', n: Number(value), span: 'days' };
    else next = { kind: value };
    find.set({ when: next });
    ondone();
  }

  let n = $state(untrack(() => (when.kind === 'last' ? when.n : 2)));
  let span = $state<Span>(untrack(() => (when.kind === 'last' ? when.span : 'weeks')));
  let count = $state(untrack(() => String(n)));

  function setLast(next: number, nextSpan: Span = span) {
    n = Math.min(MOST_LAST, Math.max(1, Math.round(next)));
    span = nextSpan;
    count = String(n);
    find.set({ when: { kind: 'last', n, span } });
  }

  function typeCount(text: string) {
    count = text.replace(/\D/gu, '').slice(0, String(MOST_LAST).length);
    const k = Number(count);
    if (count !== '' && k >= 1) setLast(k);
  }

  function countKey(event: KeyboardEvent) {
    const by = { ArrowUp: 1, ArrowDown: -1 }[event.key];
    if (by !== undefined) {
      event.preventDefault();
      setLast(n + by);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      setLast(n);
      ondone();
    }
  }
</script>

{#snippet label(words: string)}
  <span class="shrink-0 text-label text-muted">{words}</span>
{/snippet}
{#snippet fromLabel()}{@render label(t('git.find.from'))}{/snippet}
{#snippet toLabel()}{@render label(t('git.find.to'))}{/snippet}

{#snippet row(value: Preset, words: string, hint?: string)}
  <PickList.Item {value} label={words} {hint} onselect={() => choose(value)}>
    {#snippet right()}
      {#if preset === value}<Check size={16} class="text-fg" />{/if}
    {/snippet}
  </PickList.Item>
{/snippet}

<!-- As wide as what it holds: the fields as wide as the two months under them, 10 px from the panel's
     edges (its padding and this), 12 from the line before Rolling. -->
<div class="flex" data-find-when>
  <div class="w-min shrink-0 p-1.5 pr-3">
    <!-- No width of its own to ask for: the months give the half its width, and the fields take it. -->
    <div class="mb-2.5 flex w-0 min-w-full items-center gap-2">
      <Input
        bind:ref={fromField}
        value={fromValue}
        size="sm"
        class="flex-1"
        leading={fromLabel}
        placeholder={fromHint}
        invalid={wrong.from !== ''}
        aria-label={t('git.find.from')}
        aria-describedby={wrong.from !== '' ? wrongId : undefined}
        onfocus={() => (edge = 'from')}
        oninput={(e: Event & { currentTarget: HTMLInputElement }) => typing('from', e.currentTarget.value)}
        onkeydown={(e: KeyboardEvent) => fieldKey('from', e)}
        onchange={() => commit('from')}
        data-find-from
      />
      <span class="text-faint" aria-hidden="true">–</span>
      <Input
        bind:ref={toField}
        value={toValue}
        size="sm"
        class="flex-1"
        leading={toLabel}
        placeholder={toHint}
        invalid={wrong.to !== ''}
        aria-label={t('git.find.to')}
        aria-describedby={wrong.to !== '' ? wrongId : undefined}
        onfocus={() => (edge = 'to')}
        oninput={(e: Event & { currentTarget: HTMLInputElement }) => typing('to', e.currentTarget.value)}
        onkeydown={(e: KeyboardEvent) => fieldKey('to', e)}
        onchange={() => commit('to')}
        data-find-to
      />
    </div>
    {#if wrong.from !== '' || wrong.to !== ''}
      <p id={wrongId} class="-mt-1 mb-2 text-caption text-error" role="alert" data-find-wrong>
        {wrong.from || wrong.to}
      </p>
    {/if}
    <Calendar
      bind:this={calendar}
      bind:shown
      months={2}
      from={held.from}
      to={held.to}
      anchor={pending}
      last={now}
      first={firstDay(days)}
      faint={(day) => commitsOn(days, day) === 0}
      faintMonth={(month) => commitsInMonth(days, month) === 0}
      dayWords={(day) => (commitsOn(days, day) === 0 ? t('git.find.noCommits') : '')}
      label={t('git.find.days')}
      onpick={pick}
      onpreview={(day) => (preview = day)}
    />
  </div>
  <!-- Its line runs the popover's whole height, through the panel's padding to a pixel inside its edge:
       under glass to its ring. Its rows stand in from the line as far as from the panel's edge. -->
  <div
    class="-my-[calc(var(--space-inset)-1px)] w-menu shrink-0 border-l border-line py-[calc(var(--space-inset)-1px)] pl-inset glass:border-rim"
    data-find-rolling
  >
    <PickList.Root label={t('git.find.rolling')} current={preset} highlight="none">
      <PickList.List max={null}>
        <PickList.Group label={t('git.find.rolling')}>
          {@render row('today', t('git.find.today'))}
          {@render row('yesterday', t('git.find.yesterday'))}
          {@render row('7', t('git.find.lastDays', { n: 7 }))}
          {@render row('30', t('git.find.lastDays', { n: 30 }))}
          {@render row('year', t('git.find.thisYear'))}
          {#if tag}{@render row('tag', t('git.find.sinceLastTag'), visibleText(tag.name))}{/if}
        </PickList.Group>
      </PickList.List>
    </PickList.Root>
    <!-- 4 px apart: "Last 18 months" and its tick keep the column's width. -->
    <div class="mt-0.5 flex min-h-8 items-center gap-1 px-2 py-1.5" data-find-last>
      <Pressable
        class="mr-0.5 shrink-0 rounded-xs text-base"
        aria-label={t('git.find.lastOf', { n, span: spanUnit(span, n) })}
        onclick={() => {
          setLast(n);
          ondone();
        }}
        data-find-last-set
      >
        {t('git.find.last')}
      </Pressable>
      <Input
        value={count}
        size="xs"
        class={['shrink-0', count.length > 2 ? 'w-11' : count.length > 1 ? 'w-9' : 'w-control']}
        inputmode="numeric"
        style="text-align: center"
        aria-label={t('git.find.lastCount')}
        oninput={(e: Event & { currentTarget: HTMLInputElement }) => {
          typeCount(e.currentTarget.value);
          e.currentTarget.value = count;
        }}
        onkeydown={countKey}
        onblur={() => (count = String(n))}
        data-find-last-count
      />
      <Select
        label={t('git.find.lastSpan')}
        items={SPANS.map((s) => ({ value: s, label: spanUnit(s, n) }))}
        value={span}
        onchange={(s) => setLast(n, s)}
        data-find-last-span
      />
      {#if preset === 'last'}<Check size={16} class="ml-auto shrink-0 text-fg" />{/if}
    </div>
  </div>
</div>
