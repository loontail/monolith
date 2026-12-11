<script module lang="ts">
  // Calendar: months side by side, each the grid of its weeks. A range of days (its ends filled, the
  // days between on a band), one end waiting for the other (the days to the pointer lighter), open
  // ends, today ringed, the days after it off, days drawn paler (no commits), the first month that
  // can be shown; the week starting on Sunday or Monday; the months of a year and the years, which
  // its title opens. A day picked here draws the range as Git's Find does.
  import { defineMeta } from '@storybook/svelte-vite';
  import { daysAfter, monthOf, monthsAfter } from '../../../src/base/days';
  import Calendar from '../../../src/Calendar.svelte';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  /** A fixed today, so the pictures stay the same. */
  const TODAY = new Date(2026, 11, 11).getTime();
  const THIS_MONTH = monthOf(TODAY);
  const LAST_MONTH = monthsAfter(THIS_MONTH, -1);
  const day = (n: number): number => daysAfter(TODAY, n);
  /** Days without commits: weekends, and every fifth day. */
  const quiet = (at: number): boolean => {
    const d = new Date(at);
    return d.getDay() === 0 || d.getDay() === 6 || d.getDate() % 5 === 0;
  };

  const wait = (ms = 60) => new Promise((done) => setTimeout(done, ms));
  /** A month's title pressed: the months of its year; pressed again, the years. */
  async function months({ canvasElement }: { canvasElement: HTMLElement }): Promise<void> {
    await wait();
    canvasElement.querySelector<HTMLElement>('[data-calendar-title]')?.click();
  }
  /** The pointer on a day while the first end waits: the band runs from that end to it. */
  async function pointed({ canvasElement }: { canvasElement: HTMLElement }): Promise<void> {
    await wait();
    const at = canvasElement.querySelector<HTMLElement>(`[data-day="${day(-5)}"]`);
    at?.dispatchEvent(new PointerEvent('pointerenter'));
  }
  async function years({ canvasElement }: { canvasElement: HTMLElement }): Promise<void> {
    await months({ canvasElement });
    await wait();
    canvasElement.querySelector<HTMLElement>('[data-calendar-title]')?.click();
  }

  const { Story } = defineMeta({
    title: 'Kit/Fields/Calendar',
    component: Calendar,
    args: {
      label: 'Days',
      months: 1,
      shown: THIS_MONTH,
      last: TODAY,
      from: day(-9),
      to: day(-3),
      onpick: () => undefined,
    },
    argTypes: {
      months: { control: { type: 'number', min: 1, max: 3 } },
      weekStart: { control: 'select', options: [undefined, 0, 1, 6] },
      shown: { control: 'date' },
      last: { control: 'date' },
      from: { control: 'date' },
      to: { control: 'date' },
      anchor: { control: 'date' },
      first: { control: 'date' },
    },
  });
</script>

<script lang="ts">
  /** Git's Find: a first press waits for the second end, the second closes the range. */
  let from = $state<number | null>(null);
  let to = $state<number | null>(null);
  let anchor = $state<number | null>(null);
  let shown = $state(LAST_MONTH);
  function pick(at: number): void {
    if (anchor === null) {
      anchor = at;
      from = null;
      to = null;
      return;
    }
    [from, to] = at < anchor ? [at, anchor] : [anchor, at];
    anchor = null;
  }
</script>

<!-- The props as the controls set them. -->
<Story name="Playground" />

<!-- Two months side by side, a range across them; the days without commits paler. -->
<Story
  name="Two months, a range"
  args={{
    months: 2,
    shown: LAST_MONTH,
    from: day(-20),
    to: day(-4),
    faint: quiet,
    dayWords: (at: number) => (quiet(at) ? 'no commits' : ''),
  }}
/>

<!-- One end picked: the days from it to the one under the pointer wait on a lighter band. -->
<Story
  name="Waiting for the second end"
  args={{ months: 2, shown: LAST_MONTH, from: null, to: null, anchor: day(-12) }}
  play={pointed}
/>

<!-- A range open at one end: from a day on, and up to a day. -->
<Story name="Open ends" asChild>
  <Rows>
    <Row name="from">
      <Calendar
        label="From"
        shown={THIS_MONTH}
        last={TODAY}
        from={day(-6)}
        to={null}
        onpick={() => undefined}
      />
    </Row>
    <Row name="to">
      <Calendar
        label="To"
        shown={THIS_MONTH}
        last={TODAY}
        from={null}
        to={day(-6)}
        onpick={() => undefined}
      />
    </Row>
  </Rows>
</Story>

<!-- Nothing picked; the first month that can be shown (‹ stops there); the week from Sunday. -->
<Story name="Bounds and weeks" asChild>
  <Rows>
    <Row name="nothing">
      <Calendar label="Nothing" shown={THIS_MONTH} last={TODAY} onpick={() => undefined} />
    </Row>
    <Row name="first month">
      <Calendar label="First" shown={THIS_MONTH} first={THIS_MONTH} last={TODAY} onpick={() => undefined} />
    </Row>
    <Row name="Sunday, Monday">
      <Calendar label="Sunday" shown={THIS_MONTH} last={TODAY} weekStart={0} onpick={() => undefined} />
      <Calendar label="Monday" shown={THIS_MONTH} last={TODAY} weekStart={1} onpick={() => undefined} />
    </Row>
  </Rows>
</Story>

<!-- The days in their states: under the pointer, the keys' focus on a day. -->
<Story
  name="Day states"
  args={{ from: null, to: null }}
  parameters={{ pseudo: { hover: `[data-day="${day(-8)}"]`, 'focus-visible': `[data-day="${day(-2)}"]` } }}
/>

<!-- In a month's width, as the days' grid of one month is. -->
<Story name="Months of a year" args={{ class: 'w-calendar' }} play={months} />

<Story name="Years" args={{ class: 'w-calendar' }} play={years} />

<!-- Pick two days: the first waits, the second closes the range. -->
<Story name="Picking" asChild>
  <span class="grid gap-3">
    <Calendar
      label="Days"
      months={2}
      bind:shown
      last={TODAY}
      {from}
      {to}
      {anchor}
      faint={quiet}
      onpick={pick}
    />
    <span class="text-label text-muted">
      {anchor !== null
        ? 'Now pick the other end'
        : from !== null && to !== null
          ? `${new Date(from).toDateString()} to ${new Date(to).toDateString()}`
          : 'Pick the first day'}
    </span>
  </span>
</Story>
