<script lang="ts">
  // The menu of Find's Date chip: the whole history as bars (the commits of each, under the other
  // conditions), the chosen time lit, a click on a bar keeps its days; then Any time, Today, the last
  // 7 or 30 days, since the last tag (each of them closes it), or between two dates, which keeps a
  // range at once (the time already chosen, or the history's) and shows its two dates to change.
  import { Input, PickList } from '$lib/components/ui';
  import { Check } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { barDays, barIn, dayIn, dayOf, daysAfter, rangeOf, type When } from '$lib/git/find';
  import { BARS } from '$lib/git/find.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { dateWords, figure } from './words';

  let { repo, ondone }: { repo: RepoState; ondone: () => void } = $props();
  const t = i18n.t;

  type Preset = 'any' | 'today' | '7' | '30' | 'tag' | 'range';

  let find = $derived(repo.find);
  let when = $derived(find.conditions.when);
  let now = $state(Date.now());
  let preset = $derived<Preset>(
    when.kind === 'days' ? (when.days === 30 ? '30' : when.days === 7 ? '7' : 'range') : when.kind,
  );
  /** Between dates was chosen: its dates show. */
  let ranging = $state(false);
  let showRange = $derived(ranging || when.kind === 'range');

  let bars = $derived(
    find.bars.counts.length > 0 ? find.bars : { counts: Array.from({ length: BARS }, () => 0), days: 1 },
  );
  let top = $derived(Math.max(1, ...bars.counts));
  /** The tag made last. */
  let tag = $derived.by(() => {
    let last: { name: string; at: number } | null = null;
    for (const ref of repo.refs?.tags ?? [])
      if (ref.at != null && (!last || ref.at > last.at)) last = { name: ref.name, at: ref.at };
    return last;
  });

  function choose(value: Preset) {
    now = Date.now();
    ranging = value === 'range';
    let next: When;
    if (value === 'any') next = { kind: 'any' };
    else if (value === 'today') next = { kind: 'today' };
    else if (value === 'tag' && tag) next = { kind: 'tag', name: tag.name, at: tag.at };
    else if (value === 'range') {
      if (when.kind === 'range') return;
      // What was chosen stays as a range of days to move; with nothing chosen, the whole history.
      const { since, until } = rangeOf(when, now);
      const first = barDays(bars, 0, now).from;
      next = {
        kind: 'range',
        from: dayOf(since ?? first),
        to: until === null ? dayOf(now) : daysAfter(until, -1),
      };
    } else next = { kind: 'days', days: Number(value) };
    find.set({ when: next });
    if (value !== 'range') ondone();
  }

  /** "2026-11-29" of a day, for the date fields. */
  function dateText(at: number | null): string {
    if (at === null) return '';
    const d = new Date(at);
    const two = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  }

  function setRange(side: 'from' | 'to', text: string) {
    const at = text === '' ? null : dayIn(text, Date.now());
    const range = when.kind === 'range' ? when : { kind: 'range' as const, from: null, to: null };
    const next = { ...range, [side]: at };
    find.set({ when: next.from === null && next.to === null ? { kind: 'any' } : next });
  }

  /** A bar's click: its days. */
  function pick(event: MouseEvent & { currentTarget: SVGSVGElement }) {
    const box = event.currentTarget.getBoundingClientRect();
    const count = bars.counts.length;
    const i = Math.floor(((event.clientX - box.left) / box.width) * count);
    if (i < 0 || i >= count) return;
    now = Date.now();
    const { from, to } = barDays(bars, i, now);
    ranging = false;
    find.set({ when: { kind: 'range', from, to } });
  }

  /** "Nov 3 – Nov 5: 12 commits", "Nov 29: 3 commits". */
  function barWords(i: number, n: number): string {
    const { from, to } = barDays(bars, i, now);
    const days = from === to ? dateWords(from, now) : `${dateWords(from, now)} – ${dateWords(to, now)}`;
    return t('git.find.barOf', { days, n: figure(n) });
  }

  const W = 240;
  const H = 34;
  const GAP = 2;
  let bar = $derived((W - GAP * (bars.counts.length - 1)) / bars.counts.length);
  let middle = $derived(Math.floor(bars.counts.length / 2));
</script>

<div class="grid gap-1 px-1.5 pt-1.5 pb-0.5" data-find-when>
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions (the times under it do the same from the keys) -->
  <svg
    class="strip w-full cursor-pointer"
    viewBox="0 0 {W} {H}"
    preserveAspectRatio="none"
    role="img"
    aria-label={t('git.find.histogram')}
    onclick={pick}
    data-find-bars={bars.days}
  >
    {#each bars.counts as n, i (i)}
      {@const h = n === 0 ? 1.5 : Math.max(3, (n / top) * H)}
      <rect
        class={barIn(bars, i, when, now) ? 'on' : 'off'}
        x={i * (bar + GAP)}
        y={H - h}
        width={bar}
        height={h}
        rx="1"
      >
        <title>{barWords(i, n)}</title>
      </rect>
    {/each}
  </svg>
  <div class="flex justify-between text-caption text-faint tabular-nums">
    <span>{dateWords(barDays(bars, 0, now).from, now)}</span>
    <span>{dateWords(barDays(bars, middle, now).from, now)}</span>
    <span>{dateWords(barDays(bars, bars.counts.length - 1, now).to, now)}</span>
  </div>
</div>
{#snippet row(value: Preset, label: string, hint?: string)}
  <PickList.Item {value} {label} {hint} onselect={() => choose(value)}>
    {#snippet right()}
      {#if value === 'range' ? showRange : preset === value && !ranging}<Check
          size={16}
          class="text-fg"
        />{/if}
    {/snippet}
  </PickList.Item>
{/snippet}

<div class="mx-1 my-[5px] h-px bg-line" aria-hidden="true"></div>
<PickList.Root label={t('git.find.date')} current={preset}>
  <PickList.List max={null}>
    {@render row('any', t('git.find.anyTime'))}
    {@render row('today', t('git.find.today'))}
    {@render row('7', t('git.find.lastDays', { n: 7 }))}
    {@render row('30', t('git.find.lastDays', { n: 30 }))}
    {#if tag}{@render row('tag', t('git.find.sinceLastTag'), visibleText(tag.name))}{/if}
    {@render row('range', t('git.find.between'))}
  </PickList.List>
</PickList.Root>
{#if showRange}
  <div class="grid grid-cols-2 gap-1.5 px-1.5 pt-1 pb-1.5">
    <Input
      type="date"
      size="xs"
      aria-label={t('git.find.from')}
      value={dateText(when.kind === 'range' ? when.from : null)}
      onchange={(e) => setRange('from', e.currentTarget.value)}
      data-find-from
    />
    <Input
      type="date"
      size="xs"
      aria-label={t('git.find.to')}
      value={dateText(when.kind === 'range' ? when.to : null)}
      onchange={(e) => setRange('to', e.currentTarget.value)}
      data-find-to
    />
  </div>
{/if}

<style>
  .strip {
    height: 34px;
  }
  rect.off {
    fill: var(--line-strong);
  }
  rect.on {
    fill: var(--fg);
  }
  @media (forced-colors: active) {
    rect.off {
      fill: GrayText;
    }
    rect.on {
      fill: Highlight;
    }
  }
</style>
