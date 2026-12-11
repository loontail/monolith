<script lang="ts">
  // One phase of a workflow, the same row in the list's branch and in the workflow's view: its mark,
  // its name (600 while it works or where it failed, 500 else, muted while it waits or where it
  // stands for phases the run is past), and at its right its time or how its agents stand. In the
  // list (`level` 1 and deeper) it hangs off the row above by the tree's lines, 36 px high. In the
  // view (`level` 0) it is a node on the run's line: the line comes from above (`above`) and goes on
  // below (`below`), the agents that hang off that line under it; a stretch the run is past is
  // lighter. What it does and its facts stand under its name. A row that opens its agents is a button that says whether it is open.
  import type { HTMLAttributes } from 'svelte/elements';
  import type { FactPart } from '$lib/agents/words';
  import { CutText, Pressable, StateMark, TreeLines, type MarkState } from '@monolith/design-system';
  import { cn } from '@monolith/design-system/utils';

  interface Props extends Omit<HTMLAttributes<HTMLElement>, 'title' | 'children' | 'onclick' | 'class'> {
    mark: MarkState;
    /** The mark's name, where it is not the state's ("Not started"). */
    markLabel?: string;
    title: string;
    tone: 'now' | 'plain' | 'quiet';
    /** After the name, faint: how many agents it had ("14 agents"). */
    count?: string;
    value?: string;
    /** Under the name in the workflow's view: what it does, and its facts. */
    detail?: string | null;
    facts?: readonly FactPart[];
    /** 0: a node of the workflow's view; 1 hangs off the list's row of its workflow. */
    level?: number;
    bars?: readonly boolean[];
    last?: boolean;
    hasKids?: boolean;
    above?: boolean;
    below?: boolean;
    /** The line above it, and the one below it, are stretches the run is past. */
    abovePast?: boolean;
    belowPast?: boolean;
    /** Whether its agents show, for a row that opens them. */
    expanded?: boolean;
    selected?: boolean;
    onclick?: (event: MouseEvent) => void;
  }

  let {
    mark,
    markLabel,
    title,
    tone,
    count,
    value,
    detail = null,
    facts = [],
    level = 0,
    bars = [],
    last = false,
    hasKids = false,
    above = false,
    below = false,
    abovePast = false,
    belowPast = false,
    expanded,
    selected = false,
    onclick,
    ...rest
  }: Props = $props();

  /** Between a name and its count, and between facts. */
  const SEP = ' · ';
  const TONE = { now: 'font-semibold text-fg', plain: 'font-medium', quiet: 'text-muted' } as const;

  /** Its sides, an ItemRow's (`--row-side`): the tree's lines hang from them (TreeLines). */
  const SIDES = '[--row-side:var(--row-x,var(--space-card))]';

  let node = $derived(level === 0);
  let root = $derived(
    node
      ? `relative flex min-w-0 gap-icon px-(--row-side) py-card-y text-row text-fg ${SIDES}`
      : `relative flex min-h-row-card min-w-0 items-center gap-icon pr-(--row-side) text-row text-fg ${SIDES}`,
  );
  // A phase's mark on the words of the row it hangs off, a level 26 px on (KidRow's).
  let pad = $derived(
    node ? undefined : `padding-left: calc(var(--row-side) + ${level} * var(--space-kid-step))`,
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

{#snippet name()}
  <!-- The count stays whole; the title gives way. -->
  <span class="flex min-w-0 flex-1">
    <CutText text={title} tip class={TONE[tone]} />
    {#if count}<span class={cn('shrink-0 whitespace-pre', selected ? 'text-muted' : 'text-faint')}>
        {SEP}{count}
      </span>{/if}
  </span>
{/snippet}

{#snippet content()}
  {#if node}
    {#if above}<span
        class={cn(
          'rail top-0 h-[calc(var(--space-card-y)+var(--spacing)*2.5-var(--space-kid-drop))]',
          abovePast && 'past',
        )}
        aria-hidden="true"
      ></span>{/if}
    {#if below}<span
        class={cn(
          'rail top-[calc(var(--space-card-y)+var(--spacing)*2.5+var(--space-kid-drop))] bottom-0',
          belowPast && 'past',
        )}
        aria-hidden="true"
      ></span>{/if}
    <span class="grid h-5 w-4 shrink-0 place-items-center"><StateMark state={mark} label={markLabel} /></span>
    <span class="grid min-w-0 flex-1">
      <span class="flex h-5 min-w-0 items-center gap-2">
        {@render name()}
        {#if value}<span class="shrink-0 text-muted tabular-nums">{value}</span>{/if}
      </span>
      {#if detail}
        <span
          class={cn(
            'wrap-anywhere',
            tone === 'quiet' && !selected ? 'text-faint' : tone === 'now' ? 'text-fg' : 'text-muted',
          )}
        >
          {detail}
        </span>
      {/if}
      {#if facts.length > 0}
        <span class={cn('mt-px text-label tabular-nums', selected ? 'text-muted' : 'text-faint')}>
          {#each facts as part, i (i)}{#if i > 0}{SEP}{/if}<span class={cn(part.error && 'text-error')}>
              {part.text}
            </span>{/each}
        </span>
      {/if}
    </span>
  {:else}
    <TreeLines {level} {bars} {last} />
    <StateMark state={mark} label={markLabel} />
    {@render name()}
    {#if value}
      <CutText text={value} tip class="max-w-[50%] shrink-0 text-muted tabular-nums" />
    {/if}
    {#if hasKids}
      <span
        class="rail top-[calc(50%+var(--space-kid-drop))] bottom-0"
        style:left="calc(var(--row-side) + var(--space-kid-x) + {level} * var(--space-kid-step))"
        aria-hidden="true"
      ></span>
    {/if}
  {/if}
{/snippet}

<style>
  /* The tree's line (TreeLines): under the middle of the mark it leaves. */
  .rail {
    position: absolute;
    left: calc(var(--row-side) + var(--space-kid-x));
    width: calc(var(--spacing) * 0.5);
    background: var(--line-strong);
    pointer-events: none;
  }
  .rail.past {
    background: var(--fg-faint);
  }
</style>
