<script lang="ts">
  // When in the Find window: the commits of each of the last days (under the other conditions) as
  // bars, the chosen days lit, a click on one keeps that day; Any, Today, 7 days, 30 days, or a
  // range of days typed in.
  import { Chips, Input } from '$lib/components/ui';
  import { dayIn, daysAfter, rangeOf, type When } from '$lib/git/find';
  import { STRIP_DAYS } from '$lib/git/find.svelte';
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

  let days = $derived(
    find.days.length === STRIP_DAYS ? find.days : Array.from({ length: STRIP_DAYS }, () => 0),
  );
  let from = $derived(find.daysFrom || daysAfter(Date.now(), 1 - STRIP_DAYS));
  let top = $derived(Math.max(1, ...days));
  let range = $derived(rangeOf(when, Date.now()));
  const dayAt = (i: number) => daysAfter(from, i);
  const lit = (i: number) => {
    const at = dayAt(i);
    return (range.since === null || at >= range.since) && (range.until === null || at < range.until);
  };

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

  /** A bar's click: that day alone. */
  function pick(event: MouseEvent & { currentTarget: SVGSVGElement }) {
    const box = event.currentTarget.getBoundingClientRect();
    const i = Math.floor(((event.clientX - box.left) / box.width) * STRIP_DAYS);
    if (i < 0 || i >= STRIP_DAYS) return;
    const day = dayAt(i);
    ranging = false;
    find.set({ when: { kind: 'range', from: day, to: day } });
  }

  const W = 288;
  const H = 34;
  const GAP = 2;
  let bar = $derived((W - GAP * (STRIP_DAYS - 1)) / STRIP_DAYS);
</script>

<div class="grid gap-1.5" data-find-when>
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions (the presets and the range below do the same from the keys) -->
  <svg
    class="strip w-full cursor-pointer"
    viewBox="0 0 {W} {H}"
    preserveAspectRatio="none"
    role="img"
    aria-label={t('git.find.whenStrip', { n: STRIP_DAYS })}
    onclick={pick}
  >
    {#each days as n, i (i)}
      {@const h = n === 0 ? 1.5 : Math.max(3, (n / top) * H)}
      <rect
        class={lit(i) && when.kind !== 'any' ? 'on' : 'off'}
        x={i * (bar + GAP)}
        y={H - h}
        width={bar}
        height={h}
        rx="1"
      >
        <title>{t('git.find.dayOf', { day: dayWords(dayAt(i)), n })}</title>
      </rect>
    {/each}
  </svg>
  <div class="flex justify-between text-caption text-faint tabular-nums">
    <span>{dayWords(dayAt(0))}</span>
    <span>{dayWords(dayAt(Math.floor(STRIP_DAYS / 2)))}</span>
    <span>{dayWords(dayAt(STRIP_DAYS - 1))}</span>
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
    fill: var(--fg-faint);
    opacity: 0.45;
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
