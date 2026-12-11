<script lang="ts" module>
  import { tv } from './tv';

  const look = tv({
    base: 'pill inline-flex h-5 max-w-[124px] min-w-0 shrink-0 items-stretch overflow-hidden border border-transparent text-caption leading-font whitespace-nowrap select-none',
    variants: {
      kind: {
        head: 'bg-ref-head font-semibold text-on-ref',
        local: 'bg-ref-local text-on-ref',
        worktree: 'bg-ref-worktree text-on-ref',
        remote: 'border-line-strong text-fg',
        tag: 'border-line-strong text-fg',
      },
      // A pill that does something when clicked: under the pointer a veil twice a row's, so it shows
      // over the row's own, and a deeper one pressed (`.live`); an outlined one's edge firms up too.
      live: {
        true: 'live',
      },
    },
    compoundVariants: [{ live: true, kind: ['remote', 'tag'], class: 'over:border-edge' }],
  });
</script>

<script lang="ts">
  // A branch or a tag at its commit, by its kind's colour: HEAD's branch (in bold, a check before
  // its name), a local one, one checked out in another worktree, a remote's alone, a tag (its mark
  // before the name). After the name where the branch is: a computer here, a cloud on its remote (a
  // local branch and its remote's at one commit are one pill), and the folder with a branch of
  // another worktree, all three marks of one size. Its tooltip (`tip`) says only what the pill does
  // not show.
  // On the graph it takes its commit's line's colour (`lane`) instead of its kind's: every branch and
  // tag on the line itself, its words and marks in `--on-lane`, its places at a darker end; HEAD's
  // branch is told by its check (and its bold name). Where Find does not keep the row, a grey outline.
  // With `onclick` it answers the pointer: a veil over it, deeper while pressed, fading in and out
  // (`data-press`: pressed, it is what is pressed, not the row). It takes no focus of its own: the
  // graph's rows are a list's options, and the refs column has its keys. A double click selects none
  // of its text.
  // What runs on it (`live`) shows on it, taking no room of its own: a spinner where its check stands
  // or in its cloud's place, the share done shaded in its words' colour with a 2 px line along its foot
  // and the figure in its tail (× there under the pointer where it can be stopped: `oncancel`); a ring
  // of its colour once it went well; a red rim and an alert mark once it failed.
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from './base/utils';
  import CutText from './CutText.svelte';
  import { Check, CircleAlert, Cloud, FolderGit2, GitCommitHorizontal, Laptop, Tag, X } from './icons';
  import Spinner from './Spinner.svelte';
  import { tipProps } from './tip';
  import type { RefPillProps } from './types';

  let {
    kind,
    name,
    current = false,
    detached = false,
    places,
    tip,
    lane,
    live,
    oncancel,
    class: className,
    ...rest
  }: RefPillProps = $props();
  const t = i18n.t;

  /** By its kind's colours, its line's, or grey. */
  let tone = $derived(lane === undefined ? 'kind' : lane === 'off' ? 'off' : 'lane');
  /** On a ground of its own that its words are white (or `--on-lane`) on: its places at a darker end. */
  let filled = $derived(
    tone === 'kind' ? kind === 'head' || kind === 'local' || kind === 'worktree' : tone === 'lane',
  );
  let marks = $derived(
    (['local', 'worktree', 'remote'] as const).filter((place) => places?.[place] === true),
  );
  const WORDS = { local: 'ui.ref.local', worktree: 'ui.ref.worktree', remote: 'ui.ref.remote' } as const;
  let where = $derived(marks.map((place) => t(WORDS[place])).join(', '));
  let running = $derived(live?.state === 'running' ? live : null);
  /** The spinner stands in the mark's place before the name, unless it turns in the cloud's. */
  let spins = $derived(running !== null && running.how !== 'cloud');
  /** What goes to or comes from its remote turns in its cloud's place, a cloud or not. */
  let cloudSpins = $derived(running?.how === 'cloud');
  /** The figure in its tail. */
  let percent = $derived(running?.percent == null ? null : Math.round(running.percent));
  let failed = $derived(live?.state === 'failed');
  let news = $derived(live?.state === 'done' && live.news ? live.news : null);
  /** Its tail: its places, what turns in its cloud's, the figure, × under the pointer. */
  let tail = $derived(
    marks.length > 0 || cloudSpins || percent !== null || news !== null || oncancel != null,
  );
  /** Its places stand in the tail, but where the figure takes their place. */
  let showsPlaces = $derived(percent === null || cloudSpins);
  /** A mark before the name: the commit's, HEAD's check or the tag's, or what runs or failed. */
  let lead = $derived(detached || current || kind === 'tag' || spins || failed);
  /** What a mark is in where it is not on the pill's own ground: its kind's muted. */
  let quiet = $derived(tone === 'kind' && !filled ? 'text-muted' : undefined);
</script>

<span
  {...rest}
  {...tip ? tipProps({ text: tip, lines: true }) : {}}
  class={cn(
    look({ kind: tone === 'kind' ? kind : undefined, live: rest.onclick != null }),
    tone !== 'kind' && tone,
    className,
  )}
  style:--pill-line={lane && lane !== 'off' ? lane.line : undefined}
  data-ref={kind}
  data-tone={tone === 'kind' ? undefined : tone}
  style:--ref-done={percent === null ? undefined : `${percent}%`}
  data-press={rest.onclick != null ? '' : undefined}
  data-ref-live={live?.state}
  data-ref-leaving={running?.how === 'leave' ? '' : undefined}
  aria-busy={running ? 'true' : undefined}
>
  <!-- However narrow the pill, the name gives way before the mark before it: the mark keeps its
       room, and what does not fit is cut at the pill's right edge, never drawn over the places. -->
  <span
    class={cn(
      'flex items-center gap-1 pl-[5px]',
      lead ? 'min-w-[21px]' : 'min-w-0',
      marks.length > 0 && filled ? 'pr-1' : 'pr-1.5',
    )}
    data-ref-name
  >
    {#if spins}
      <span class="grid size-3 shrink-0 place-items-center"><Spinner size={9} class="live-spin" /></span>
    {:else if failed}
      <span class="shrink-0" role="img" aria-label={t('ui.ref.failed')}><CircleAlert size={12} /></span>
    {:else if detached}
      <GitCommitHorizontal size={12} class="shrink-0 opacity-85" />
    {:else if current}
      <span class="shrink-0" role="img" aria-label={t('ui.ref.current')}><Check size={12} /></span>
    {:else if kind === 'tag'}
      <Tag size={12} class={cn('shrink-0', quiet)} />
    {/if}
    <!-- Its whole name is its tooltip while it is cut, where the pill has none of its own. -->
    <CutText text={name} tip={!tip} class="leading-font" />
  </span>
  {#if tail}
    <!-- Its places (the cloud turning where its remote is read or written), the figure; under the
         pointer × over them where it can be stopped, so the tail keeps its width. -->
    <span
      class={cn(
        'flex shrink-0 items-center gap-[3px] pr-[5px] tabular-nums',
        filled ? 'bg-ref-tail pl-[5px]' : cn('-ml-0.5', quiet),
      )}
      data-ref-places={marks.join(' ')}
    >
      <span class="slot grid place-items-center">
        <span class="flex items-center gap-[3px]">
          {#if showsPlaces && marks.length > 0}
            <span class="flex items-center gap-[3px]" role="img" aria-label={where}>
              {#if places?.local}<Laptop size={12} />{/if}
              {#if places?.worktree}<FolderGit2 size={12} />{/if}
              {#if places?.remote && !cloudSpins}<Cloud size={12} />{/if}
            </span>
          {/if}
          {#if cloudSpins}<span class="grid size-3 place-items-center">
              <Spinner size={9} class="live-spin" />
            </span>{/if}
          {#if percent !== null}
            <span
              class="figure"
              role="progressbar"
              aria-label={running?.label}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              data-ref-percent
            >
              {percent}%
            </span>
          {/if}
        </span>
        {#if oncancel}{@render stop()}{/if}
      </span>
      {#if news !== null}<span class="news" data-ref-news>↓{news}</span>{/if}
    </span>
  {/if}
</span>

{#snippet stop()}
  <!-- Under the pointer it stands over the figure or the marks; the keys stop it with Esc. -->
  <button
    type="button"
    tabindex="-1"
    class="stop place-items-center"
    aria-label={t('ui.cancel')}
    onclick={(e) => {
      e.stopPropagation();
      oncancel?.();
    }}
    ondblclick={(e) => e.stopPropagation()}
    data-ref-stop
  >
    <X size={12} />
  </button>
{/snippet}

<style>
  .pill {
    border-radius: var(--radius-xs);
  }
  /* Its veils as colours in layers it keeps at rest (theme.css `--veil`): the row's veil twice under
     the pointer, the press's over them. */
  .live {
    background-image:
      linear-gradient(var(--veil), var(--veil)), linear-gradient(var(--veil-under), var(--veil-under)),
      linear-gradient(var(--veil-under), var(--veil-under));
  }
  .live:hover {
    --veil-under: var(--hover);
  }
  .live:active {
    --veil: var(--pressed);
  }
  /* Under glass its border is a ring inside it of the same colour, the one edge it has (a filled
     one's is its own ground, so the ring does not show): its padding takes the border's pixel, and
     one filled is lit along its top. */
  :global(:root[data-glass]) .pill {
    --pill-ring: transparent;
    padding: 1px;
    border-width: 0;
    box-shadow: inset 0 0 0 1px var(--pill-ring);
  }
  :global(:root[data-glass]) .pill:is([data-ref='remote'], [data-ref='tag']):not([data-tone]) {
    --pill-ring: var(--line-strong);
  }
  :global(:root[data-glass])
    .pill:is([data-ref='head'], [data-ref='local'], [data-ref='worktree']):not([data-tone]),
  :global(:root[data-glass]) .lane {
    box-shadow:
      inset 0 1px 0 var(--pill-light),
      inset 0 0 0 1px var(--pill-ring);
  }
  /* Its places' darker end reaches the pill's edge, under the ring's pixel: no strip of the pill's
     own ground round it. The pixel it takes on the right is its padding's, so nothing moves; along
     its top it carries the pill's light on, which it covers. */
  :global(:root[data-glass]) .pill [data-ref-places]:global(.bg-ref-tail) {
    margin: -1px -1px -1px 0;
    padding-right: 6px;
    box-shadow: inset 0 1px 0 var(--pill-light);
  }
  :global(:root[data-glass]) .lane {
    --pill-ring: var(--pill-line);
  }
  :global(:root[data-glass]) .off {
    --pill-ring: var(--line-strong);
  }
  .pill[data-ref='tag'] {
    border-radius: 10px;
  }
  /* In its line's colour: every branch (HEAD's, a local one, one of another worktree, a remote's)
     and every tag on the line itself, its words and marks in the colour that reads on it. */
  .lane {
    border-color: var(--pill-line);
    background-color: var(--pill-line);
    color: var(--on-lane);
  }
  /* Off what Find keeps: a grey outline, the words and marks of what cannot be used. */
  .off {
    border-color: var(--line-strong);
    color: var(--fg-disabled);
  }
  .pill[data-ref='head'][data-tone] {
    font-weight: var(--weight-semibold);
  }
  /* ---- What runs on it ---- */
  .pill[data-ref-live] {
    position: relative;
  }
  .pill :global(.live-spin) {
    --spinner-head: currentColor;
    --spinner-track: var(--live-track);
  }
  /* The share done: its words' colour over it up to the figure, a firmer line of it along its foot. */
  .pill[style*='--ref-done']::before,
  .pill[style*='--ref-done']::after {
    content: '';
    position: absolute;
    left: 0;
    width: var(--ref-done);
    background: currentColor;
    pointer-events: none;
    transition: width var(--motion-move) linear;
  }
  .pill[style*='--ref-done']::before {
    inset-block: 0;
    opacity: 0.2;
  }
  .pill[style*='--ref-done']::after {
    bottom: 0;
    height: 2px;
    opacity: 0.8;
  }
  /* The figure keeps the width of 100 %, so it never moves what is beside it as it grows. */
  .figure {
    min-width: 4ch;
    text-align: end;
  }
  /* × and what it stands over share one place: the tail keeps its width. */
  .slot > :global(*) {
    grid-area: 1 / 1;
  }
  .stop {
    display: none;
    color: inherit;
    cursor: default;
  }
  .pill:hover .stop {
    display: grid;
  }
  .pill:hover .slot > :first-child {
    visibility: hidden;
  }
  .pill[data-ref-leaving] {
    opacity: 0.55;
  }
  /* It went well: one ring of its colour spreads from it and goes. */
  .pill[data-ref-live='done'] {
    animation: ref-ring var(--motion-ring) var(--ease-exit) 1 both;
  }
  @keyframes ref-ring {
    from {
      outline: 2px solid var(--pill-line, var(--line-strong));
      outline-offset: 0;
    }
    to {
      outline: 2px solid transparent;
      outline-offset: 4px;
    }
  }
  .news {
    padding-left: 2px;
    animation: ref-news var(--motion-told) var(--ease-exit) 1 both;
  }
  @keyframes ref-news {
    0%,
    70% {
      opacity: 1;
    }
    to {
      opacity: 0;
    }
  }
  .pill[data-ref-live='failed'] {
    outline: 1.5px solid var(--error-fill);
    outline-offset: 1px;
  }
  @media (prefers-reduced-motion: reduce) {
    .pill[data-ref-live='done'],
    .news {
      animation: none;
    }
  }
  @media (forced-colors: active) {
    .pill[style*='--ref-done']::before {
      background: Highlight;
    }
    .pill[data-ref-live='failed'] {
      outline-color: CanvasText;
    }
  }
</style>
