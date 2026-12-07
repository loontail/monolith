<script lang="ts" module>
  import { tv } from './tv';

  const look = tv({
    base: 'pill inline-flex h-5 max-w-[124px] min-w-0 shrink-0 items-stretch overflow-hidden border border-transparent text-caption leading-none whitespace-nowrap select-none',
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
        true: 'live cursor-pointer',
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
  // On the graph it takes its commit's line's colour (`lane`) instead of its kind's: edged by the
  // line, a local branch on the line's soft ground, a remote's or a tag outlined, HEAD's branch on
  // the line itself; its marks in the line's colour. Where Find does not keep the row, a grey outline.
  // With `onclick` it answers the pointer: a veil over it, deeper while pressed, fading in and out
  // (`data-press`: pressed, it is what is pressed, not the row). It takes no focus of its own: the
  // graph's rows are a list's options, and the refs column has its keys. A double click selects none
  // of its text.
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import CutText from './CutText.svelte';
  import { Check, Cloud, FolderGit2, GitCommitHorizontal, Laptop, Tag } from './icons';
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
    class: className,
    ...rest
  }: RefPillProps = $props();
  const t = i18n.t;

  /** By its kind's colours, its line's, or grey. */
  let tone = $derived(lane === undefined ? 'kind' : lane === 'off' ? 'off' : 'lane');
  /** On a ground of its own that its words are white (or `--on-lane`) on: its places at a darker end. */
  let filled = $derived(
    tone === 'kind'
      ? kind === 'head' || kind === 'local' || kind === 'worktree'
      : tone === 'lane' && kind === 'head',
  );
  let marks = $derived(
    (['local', 'worktree', 'remote'] as const).filter((place) => places?.[place] === true),
  );
  const WORDS = { local: 'ui.ref.local', worktree: 'ui.ref.worktree', remote: 'ui.ref.remote' } as const;
  let where = $derived(marks.map((place) => t(WORDS[place])).join(', '));
  /** A mark before the name: the commit's, HEAD's check or the tag's. */
  let lead = $derived(detached || current || kind === 'tag');
  /** What a mark is in where it is not on the pill's own ground: its kind's muted, its line's colour. */
  let quiet = $derived(tone === 'kind' ? 'text-muted' : tone === 'lane' ? 'lane-mark' : undefined);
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
  style:--pill-soft={lane && lane !== 'off' ? lane.soft : undefined}
  data-ref={kind}
  data-tone={tone === 'kind' ? undefined : tone}
  data-press={rest.onclick != null ? '' : undefined}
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
    {#if detached}
      <GitCommitHorizontal size={12} class="shrink-0 opacity-85" />
    {:else if current}
      <span class="shrink-0" role="img" aria-label={t('ui.ref.current')}><Check size={12} /></span>
    {:else if kind === 'tag'}
      <Tag size={12} class={cn('shrink-0', quiet)} />
    {/if}
    <!-- Its whole name is its tooltip while it is cut, where the pill has none of its own. -->
    <CutText text={name} tip={!tip} class="leading-[18px]" />
  </span>
  {#if marks.length > 0}
    <span
      class={cn(
        'flex shrink-0 items-center gap-[3px] pr-[5px]',
        filled ? 'bg-ref-tail pl-[5px]' : cn('-ml-0.5', quiet),
      )}
      role="img"
      aria-label={where}
      data-ref-places={marks.join(' ')}
    >
      {#if places?.local}<Laptop size={12} />{/if}
      {#if places?.worktree}<FolderGit2 size={12} />{/if}
      {#if places?.remote}<Cloud size={12} />{/if}
    </span>
  {/if}
</span>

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
  :global(:root[data-glass]) .lane[data-ref='head'] {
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
  /* In its line's colour: edged by it, a local branch's (one of another worktree too) on its soft
     ground, a remote's and a tag outlined on the row's, HEAD's branch on the line itself. */
  .lane {
    border-color: var(--pill-line);
    background-color: var(--pill-soft);
    color: var(--fg);
  }
  .lane:is([data-ref='remote'], [data-ref='tag']) {
    background-color: transparent;
  }
  .lane[data-ref='head'] {
    background-color: var(--pill-line);
    color: var(--on-lane);
  }
  /* Its own marks only: the ellipsis of a cut name (CutText's `.mark`) keeps the words' colour, which
     on HEAD's pill, drawn on the line itself, is the one it shows in. */
  .lane :global(.lane-mark) {
    color: var(--pill-line);
  }
  /* Off what Find keeps: a grey outline, the words and marks of what cannot be used. */
  .off {
    border-color: var(--line-strong);
    color: var(--fg-disabled);
  }
  .pill[data-ref='head'][data-tone] {
    font-weight: 600;
  }
</style>
