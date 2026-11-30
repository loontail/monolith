<script lang="ts">
  // When in the Find window: the whole history as bars (the commits of each, under the other
  // conditions), the chosen days lit, a click on a bar keeps its days; Any, Today, 7 days, 30 days,
  // or a range of days typed in.
  import { Chips, Input } from '$lib/components/ui';
  import { barDays, barIn, dayIn, type When } from '$lib/git/find';
  import { BARS } from '$lib/git/find.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { dayWords } from './words';

  let { repo }: { repo: RepoState } = $props();
  const t = i18n.t;

  let find = $derived(repo.find);
  let when = $derived(find.conditions.when);
  type Preset = 'any' | 'today' | '7' | '30' | 'range';
  let preset = $derived<Preset>(
    when.kind === 'days' ? (when.days === 30 ? '30' : when.days === 7 ? '7' : 'range') : when.kind,
  );
  /** Range… was chosen, before a day was typed. */
  let ranging = $state(false);
  let showRange = $derived(ranging || preset === 'range');

  let now = $state(Date.now());
  let bars = $derived(
    find.bars.counts.length > 0 ? find.bars : { counts: Array.from({ length: BARS }, () => 0), days: 1 },
  );
  let top = $derived(Math.max(1, ...bars.counts));
  /** "Nov 3 – Nov 5", "Nov 29": the days of a bar. */
  function barWords(i: number): string {
    const { from, to } = barDays(bars, i, now);
    return from === to ? dayWords(from) : `${dayWords(from)} – ${dayWords(to)}`;
  }

  function choose(value: Preset) {
    ranging = value === 'range';
    if (value === 'range') return;
    const next: When =
      value === 'any'
        ? { kind: 'any' }
        : value === 'today'
          ? { kind: 'today' }
          : { kind: 'days', days: Number(value) };
    find.set({ when: next });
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
    const now = when.kind === 'range' ? when : { kind: 'range' as const, from: null, to: null };
    const next = { ...now, [side]: at };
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

  const W = 288;
  const H = 34;
  const GAP = 2;
  let bar = $derived((W - GAP * (bars.counts.length - 1)) / bars.counts.length);
</script>

<div class="grid gap-1.5" data-find-when>
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions (the presets and the range below do the same from the keys) -->
  <svg
    class="strip w-full cursor-pointer"
    viewBox="0 0 {W} {H}"
    preserveAspectRatio="none"
    role="img"
    aria-label={t('git.find.whenStrip')}
    onclick={pick}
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
        <title>{t('git.find.dayOf', { day: barWords(i), n })}</title>
      </rect>
    {/each}
  </svg>
  <div class="flex justify-between text-caption text-faint tabular-nums">
    <span>{dayWords(barDays(bars, 0, now).from)}</span>
    <span>{dayWords(barDays(bars, Math.floor(bars.counts.length / 2), now).from)}</span>
    <span>{dayWords(barDays(bars, bars.counts.length - 1, now).to)}</span>
  </div>
  <Chips
    label={t('git.find.when')}
    value={showRange ? 'range' : preset}
    class="flex-wrap"
    items={[
      { value: 'any', label: t('git.find.any') },
      { value: 'today', label: t('git.find.today') },
      { value: '7', label: t('git.find.days', { n: 7 }) },
      { value: '30', label: t('git.find.days', { n: 30 }) },
      { value: 'range', label: t('git.find.range') },
    ]}
    onchange={choose}
  />
  {#if showRange}
    <div class="grid grid-cols-2 gap-1.5">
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
</div>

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
