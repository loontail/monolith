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
      // over the row's own, and a deeper one pressed; an outlined one's edge firms up too.
      live: {
        true: 'cursor-pointer over:[background-image:linear-gradient(var(--hover),var(--hover)),linear-gradient(var(--hover),var(--hover))] down:[background-image:linear-gradient(var(--pressed),var(--pressed)),linear-gradient(var(--hover),var(--hover)),linear-gradient(var(--hover),var(--hover))]',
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
  // another worktree, small. Its tooltip (`tip`) says only what the pill does not show.
  // With `onclick` it answers the pointer: a veil over it, deeper while pressed. It takes no focus
  // of its own: the graph's rows are a list's options, and the refs column has its keys. A double
  // click selects none of its text.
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
    class: className,
    ...rest
  }: RefPillProps = $props();
  const t = i18n.t;

  let filled = $derived(kind === 'head' || kind === 'local' || kind === 'worktree');
  let marks = $derived(
    (['local', 'worktree', 'remote'] as const).filter((place) => places?.[place] === true),
  );
  const WORDS = { local: 'ui.ref.local', worktree: 'ui.ref.worktree', remote: 'ui.ref.remote' } as const;
  let where = $derived(marks.map((place) => t(WORDS[place])).join(', '));
  /** A mark before the name: the commit's, HEAD's check or the tag's. */
  let lead = $derived(detached || current || kind === 'tag');
</script>

<span
  {...rest}
  {...tip ? tipProps({ text: tip, lines: true }) : {}}
  class={cn(look({ kind, live: rest.onclick != null }), className)}
  data-ref={kind}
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
      <Tag size={12} class="shrink-0 text-muted" />
    {/if}
    <!-- Its whole name is its tooltip while it is cut, where the pill has none of its own. -->
    <CutText text={name} tip={!tip} class="leading-[18px]" />
  </span>
  {#if marks.length > 0}
    <span
      class={cn(
        'flex shrink-0 items-center gap-[3px] pr-[5px]',
        filled ? 'bg-ref-tail pl-[5px]' : '-ml-0.5 text-muted',
      )}
      role="img"
      aria-label={where}
      data-ref-places={marks.join(' ')}
    >
      {#if places?.local}<Laptop size={12} />{/if}
      {#if places?.worktree}<FolderGit2 size={10} />{/if}
      {#if places?.remote}<Cloud size={12} />{/if}
    </span>
  {/if}
</span>

<style>
  .pill {
    border-radius: var(--radius-xs);
  }
  .pill[data-ref='tag'] {
    border-radius: 10px;
  }
</style>
