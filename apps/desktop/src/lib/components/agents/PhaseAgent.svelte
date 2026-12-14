<script lang="ts">
  // One agent of a workflow's phase, the same row in the list's branch and in the workflow's view:
  // it hangs off its phase by the tree's lines, 36 px high as a kid row, its mark, its label and its
  // tokens; why it failed on a second line. The rows of a phase that stand for several agents ("5
  // finished", "3 more") are drawn the same way, muted.
  import type { HTMLAttributes } from 'svelte/elements';
  import { CutText, Pressable, StateMark, TreeLines, type MarkState } from '@monolith/design-system';
  import { ChevronRight } from '@monolith/design-system/icons';
  import { cn } from '@monolith/design-system/utils';

  interface Props extends Omit<HTMLAttributes<HTMLElement>, 'title' | 'children' | 'onclick' | 'class'> {
    mark: MarkState;
    markLabel?: string;
    title: string;
    /** `quiet`: a row that stands for several agents. */
    tone?: 'plain' | 'quiet';
    value?: string;
    /** Its second line: why it failed. */
    detail?: string | null;
    level: number;
    bars?: readonly boolean[];
    last?: boolean;
    /** Its lines are a stretch its run is past: lighter. */
    past?: boolean;
    /** A row that shows more agents: whether they show. */
    expanded?: boolean;
    selected?: boolean;
    onclick?: (event: MouseEvent) => void;
  }

  let {
    mark,
    markLabel,
    title,
    tone = 'plain',
    value,
    detail = null,
    level,
    bars = [],
    last = false,
    past = false,
    expanded,
    selected = false,
    onclick,
    ...rest
  }: Props = $props();

  // Its sides an ItemRow's (`--row-side`), its mark on the words of the row it hangs off, a level
  // 26 px on (KidRow's).
  let root = $derived(
    cn(
      'relative grid min-w-0 pr-(--row-side) text-row [--row-side:var(--row-x,var(--space-card))]',
      tone === 'quiet' ? 'text-muted' : 'text-fg',
    ),
  );
  let pad = $derived(
    `padding-left: calc(var(--row-side) + ${26 * level}px)${past ? '; --tree-line: var(--fg-faint)' : ''}`,
  );
</script>

{#if onclick}
  <Pressable
    inset
    aria-expanded={expanded}
    aria-current={selected ? 'true' : undefined}
    class={cn(root, 'w-full text-left row-press', selected ? 'band-chosen' : 'row-hover')}
    style={pad}
    {onclick}
    {...rest}
  >
    {@render content()}
  </Pressable>
{:else}
  <div class={root} style={pad} {...rest}>{@render content()}</div>
{/if}

{#snippet content()}
  <TreeLines {level} {bars} {last} />
  <span class="flex min-h-row-card min-w-0 items-center gap-icon">
    <StateMark state={mark} label={markLabel} />
    <CutText text={title} tip class="flex-1" />
    {#if value}<CutText text={value} tip class="max-w-[50%] shrink-0 text-muted tabular-nums" />{/if}
    {#if expanded !== undefined}<ChevronRight
        size={14}
        class="shrink-0 text-faint chevron-turn"
        data-open={expanded || undefined}
      />{/if}
  </span>
  {#if detail}
    <!-- On the label: past the mark's 16 and the gap after it. -->
    <CutText
      text={detail}
      tip
      class="-mt-1.5 pb-2 pl-[calc(--spacing(4)+var(--space-icon))] text-label text-error"
    />
  {/if}
{/snippet}
