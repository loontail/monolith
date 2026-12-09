<script lang="ts" module>
  import { getContext, setContext } from 'svelte';

  /**
   * How a Git tool is drawn:
   * - `ghost`: its icon and, where its head has room, its name beside it (`words`), a ghost that is a
   *   plate under the pointer, 32 high; the one that is due (`word`) filled, or quieter;
   * - `seg`: one of a plate's segments (`ToolPlate`), its name after its icon, flat on the plate and
   *   lit by a veil under the pointer, its count a pill after its name;
   * - `tile`: its icon over its name, its count a pill over the icon's corner;
   * - `chip`: a small one inside a field, its name after its icon.
   */
  export type ToolLook = 'ghost' | 'seg' | 'tile' | 'chip';

  const LOOK = Symbol('git-tool-look');
  /** The look of the tools drawn inside (Filters, which `RefsFilters` draws), read as they draw. */
  export const setToolLook = (look: () => ToolLook): void => void setContext(LOOK, look);
  const toolLookHere = (): (() => ToolLook) | undefined => getContext<(() => ToolLook) | undefined>(LOOK);
</script>

<script lang="ts">
  // A Git tool: its icon, its name as far as its head has room (`words`), what it will do and its keys
  // in its tooltip, the reason in it while it cannot run; one button whether it says its name or
  // not, so that one the head names or not as its room changes keeps its place in the focus and
  // under the pointer. Pull and Push have their count: after their name ("Pull ↓1"), beside their
  // icon, whose arrow says which way ("⤓ 1"), or in a pill (`seg`, `tile`), lit in ink where it is the
  // one that is due. While its operation runs a spinner stands in the icon's place and a click stops
  // it. A count of another kind (Filters' branches in Solo) is a pill over the icon's corner, or after
  // the name of a segment. No hue says that something is due.
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { Button, Pressable, Spinner, Tip, type IconComponent } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';

  interface Count {
    way: 'push' | 'pull';
    n: number;
  }

  interface Props extends Omit<HTMLButtonAttributes, 'id' | 'onclick' | 'disabled' | 'children'> {
    ref?: HTMLButtonElement | null;
    /** The tool (`data-git-tool`); none where the caller names it its own way. */
    id?: string;
    /** The element's own id (a menu's trigger has one). */
    domId?: string;
    icon: IconComponent;
    /** Its name. */
    label: string;
    /** What it will do. */
    tip: string;
    keys?: readonly string[];
    /** How it is drawn; by default as the tools round it are (`setToolLook`), else a ghost. */
    look?: ToolLook;
    /**
     * It is the action that is due: a ghost is a filled button (`primary`) or, where another one is
     * the view's main action, a `quiet` one; a segment or a tile says its name in the words' own
     * tone and its count in ink.
     */
    word?: { look: 'primary' | 'quiet'; count?: Count; due?: boolean };
    /** Its name beside its icon; by default only the one that is due has it. */
    words?: boolean;
    /** How many it sends or brings. */
    count?: Count;
    why?: string;
    disabled?: boolean;
    running?: boolean;
    /** A count of another kind, in a pill; none at 0. */
    badge?: number;
    /** What it opens is open: it is latched on. */
    on?: boolean;
    onclick: (event: MouseEvent & { currentTarget: HTMLButtonElement }) => void;
    /** It can be stopped. */
    oncancel?: () => void;
  }

  let {
    ref = $bindable(null),
    id,
    domId,
    icon: Icon,
    label,
    tip,
    keys,
    look: asked,
    word,
    words,
    count,
    why,
    disabled = false,
    running = false,
    badge = 0,
    on,
    onclick,
    oncancel,
    class: className,
    ...rest
  }: Props = $props();

  const t = i18n.t;
  const around = toolLookHere();
  let look = $derived<ToolLook>(asked ?? around?.() ?? 'ghost');
  let cancels = $derived(running && oncancel !== undefined);
  let named = $derived(words ?? word !== undefined);
  /** What it sends or brings: the due one's, else its own. */
  let counted = $derived(word ? word.count : count);
  /** A count in a pill: a segment's, a tile's, a chip's. */
  let pills = $derived(look !== 'ghost');
  /**
   * The tooltip: what it will do where that names it ("Fetch from origin"); else its name, and what
   * it will do after it, quieter ("Push  2 commits to push to origin/main").
   */
  let says = $derived.by((): { text: string; note?: string } => {
    if (cancels) return { text: t('git.cancel') };
    if (tip === '' || tip.toLowerCase().startsWith(label.toLowerCase())) return { text: tip || label };
    return { text: label, note: tip };
  });
  let shared = $derived({
    disabled: disabled && !running,
    why: running ? undefined : why,
    busy: running && !cancels,
    'aria-label': cancels ? `${label}: ${t('git.cancel')}` : label,
    'data-git-tool': id,
    id: domId,
    'data-git-due': word && word.due !== false ? '' : undefined,
  });
  /**
   * A ghost's box in a head: 32 high and 8 round, as the first and the last stand in the island's
   * corners (`Bar` `tools`); with its name the icon 8 px in, the words 10 px from its end, 6 between;
   * an icon alone 32 square; an icon and a number 6 and 8 in. Under glass it has no border and its
   * padding takes the pixel.
   */
  let box = $derived(
    named
      ? 'gap-1.5 pr-[9px] pl-[7px] glass:pr-2.5 glass:pl-2'
      : counted && counted.n > 0
        ? 'gap-1 pr-[7px] pl-[5px] glass:pr-2 glass:pl-1.5'
        : 'w-8 px-0 glass:px-0',
  );
  /**
   * A segment fills its plate's height less its 2 px a side, 28, and is 6 round: its icon 9 px in from
   * the plate's edge, its words 10 from it; an icon alone 28 square. A tile is 32 high, its icon over
   * its name, 8 px each side. A chip is 24 high inside a field of 32, 6 round.
   */
  let own = $derived(
    look === 'seg'
      ? cn(
          'git-seg relative flex h-full shrink-0 items-center gap-1.5 rounded-sm text-label font-medium text-muted over:text-fg aria-expanded:text-fg aria-pressed:text-fg glass-ghost',
          named || (counted && counted.n > 0) || badge > 0 ? 'pr-2 pl-[7px]' : 'w-7 justify-center',
          word && 'text-fg',
        )
      : look === 'tile'
        ? cn(
            'git-tile relative flex h-8 min-w-8 shrink-0 flex-col items-center justify-center rounded-nested text-caption leading-none text-muted over:text-fg aria-expanded:text-fg aria-pressed:text-fg glass-ghost glass-open',
            named ? 'gap-0.5 px-2' : 'w-8',
            word && 'font-medium text-fg',
          )
        : cn(
            'git-chip relative flex h-6 shrink-0 items-center gap-1 rounded-sm text-label font-medium text-muted over:text-fg aria-expanded:text-fg aria-pressed:text-fg glass-ghost',
            named || badge > 0 ? 'pr-2 pl-1.5' : 'w-6 justify-center',
          ),
  );

  function press(event: MouseEvent & { currentTarget: HTMLButtonElement }) {
    if (!cancels) onclick(event);
    // The second half of a double-click that started it stops nothing.
    else if (event.detail <= 1) oncancel?.();
  }
</script>

{#snippet cornered()}{@render glyph(true)}{/snippet}

{#snippet glyph(corner: boolean)}
  <span
    class="glyph relative grid size-4 shrink-0 place-items-center"
    data-badged={(corner && (badge > 0 || (pills && counted && counted.n > 0))) || undefined}
  >
    {#if running}<Spinner />{:else}<Icon size={16} />{/if}
    {#if corner && badge > 0}<span class="badge tabular-nums" aria-hidden="true" data-git-tool-badge>
        {badge}
      </span>{:else if corner && pills && counted && counted.n > 0}<span
        class="badge tabular-nums"
        class:ink={word !== undefined}
        aria-hidden="true"
        data-git-tool-count={counted.way}
      >
        {counted.n}
      </span>{/if}
  </span>
{/snippet}

<!-- In the colour of the words beside it: the count is what is due, not a state of its own. After a
     word its arrow says which way ("Push ↑2"); after an icon, whose arrow says it, the number alone. -->
{#snippet number(c: Count | undefined)}
  {#if c && c.n > 0}
    <span class="inline-flex gap-0.5 tabular-nums" aria-hidden="true" data-git-tool-count={c.way}>
      {#if named}<span>{c.way === 'push' ? '↑' : '↓'}</span>{/if}<span>{c.n}</span>
    </span>
  {/if}
{/snippet}

<!-- A pill after the words: the count of what it sends or brings, lit in ink where it is due. -->
{#snippet pill(n: number, ink: boolean, attrs: Record<string, string>)}
  <span class="pill tabular-nums" class:ink aria-hidden="true" {...attrs}>{n}</span>
{/snippet}

{#snippet after()}
  {#if named}<span>{label}</span>{/if}
  {@render number(counted)}
{/snippet}

<Tip text={says.text} note={says.note} keys={cancels ? undefined : keys} off={why !== undefined && !running}>
  {#snippet children({ props })}
    {#if look === 'ghost'}
      <Button
        bind:ref
        {...rest}
        {...props}
        {...shared}
        variant={word?.look ?? 'ghost'}
        size="head"
        corner="nested"
        pressed={word ? undefined : on}
        leading={cornered}
        class={cn(box, className)}
        onclick={press}
        data-measure={word ? 'git-due' : named ? 'git-tool-word' : 'git-tool'}
      >
        {@render after()}
      </Button>
    {:else}
      <Pressable
        bind:ref
        {...rest}
        {...props}
        {...shared}
        pressed={on}
        inset={look !== 'tile'}
        class={cn(own, className)}
        onclick={press}
        data-measure={word ? 'git-due' : `git-${look}${named ? '-word' : ''}`}
        data-look={look}
      >
        {@render glyph(look === 'tile')}
        {#if named}<span class="whitespace-nowrap">{label}</span>{/if}
        {#if look !== 'tile'}
          {#if counted && counted.n > 0}
            {@render pill(counted.n, word !== undefined && word.due !== false, {
              'data-git-tool-count': counted.way,
            })}
          {:else if word && word.due !== false}
            <!-- Due with no number (a branch to make on its remote, Publish): its arrow alone. -->
            <span class="pill ink" aria-hidden="true" data-git-tool-count="push">↑</span>
          {:else if badge > 0}
            {@render pill(badge, false, { 'data-git-tool-badge': '' })}
          {/if}
        {/if}
      </Pressable>
    {/if}
  {/snippet}
</Tip>

<style>
  /* A count over the icon's top right corner, 14 high, its middle 2 px under the icon's top at its
     right edge: a pill of the words' ground on their colour, out of the flow, so that it comes and
     goes with no change of the button's width; the icon under it cut round it, 2 px clear, so the two
     read apart. A tile's count that is not due is quieter: the island's ground in a ring, the
     words' colour. */
  .glyph[data-badged] > :global(svg) {
    mask-image: radial-gradient(circle at 16px 2px, transparent 9px, black 9.5px);
  }
  .badge {
    position: absolute;
    top: -5px;
    left: 9px;
    display: inline-grid;
    place-items: center;
    min-width: 14px;
    height: 14px;
    padding: 0 4px;
    border-radius: 7px;
    background: var(--fg);
    color: var(--ground);
    font-size: var(--fs-caption);
    font-weight: 600;
    line-height: 14px;
    pointer-events: none;
  }
  :global([data-look='tile']) .badge:not(.ink) {
    background: var(--ground);
    box-shadow: inset 0 0 0 1px var(--edge);
    color: var(--fg);
  }
  /* A count after the words: 16 high, 8 round; quiet, the strong line's ground under the words'
     colour; due, the ink under its own words. */
  .pill {
    display: inline-grid;
    place-items: center;
    min-width: 16px;
    height: 16px;
    padding: 0 5px;
    border-radius: 8px;
    background: var(--line-strong);
    color: var(--fg);
    font-size: var(--fs-caption);
    font-weight: 600;
    line-height: 16px;
  }
  .pill.ink,
  .badge.ink {
    background: var(--primary);
    color: var(--on-primary);
  }
  :global([aria-disabled='true']) > .pill,
  :global(:disabled) > .pill {
    background: var(--fill-disabled);
    color: var(--fg-disabled);
  }

  /* A segment lies flat on its plate: a veil under the pointer and while what it opens is open, the
     press's shade as it is pressed, the chosen plate while it is latched on. A chip inside a field
     alike. Drawn by Pressable, so the rules are the page's. */
  :global(:is(.git-seg, .git-chip)) {
    transition-property: color, background-color;
    transition-duration: var(--motion-hover);
    transition-timing-function: var(--ease);
  }
  :global(
    :is(.git-seg, .git-chip):is(:hover, [aria-expanded='true']):not(:disabled, [aria-disabled='true'])
  ) {
    background-color: var(--hover);
  }
  :global(:is(.git-seg, .git-chip):active:not(:disabled, [aria-disabled='true'], [data-why])) {
    background-color: var(--pressed);
  }
  :global(:is(.git-seg, .git-chip)[aria-pressed='true']) {
    background-color: var(--plate-chosen, var(--selected));
  }
  /* Under glass they are pressed as a ghost is (`glass-ghost`: into themselves, theme.css), but lie
     flat, only the veils, but while latched on: then the chosen plate a ghost has. */
  :global(:root[data-glass] :is(.git-seg, .git-chip).glass-ghost) {
    background-image: none;
    box-shadow: none;
  }
  :global(
    :root[data-glass]
      :is(.git-seg, .git-chip).glass-ghost:is(:hover, [aria-expanded='true']):not(
        :disabled,
        [aria-disabled='true'],
        [aria-pressed='true']
      )
  ) {
    background-color: var(--hover);
    background-image: none;
    box-shadow: none;
  }
  :global(
    :root[data-glass]
      :is(.git-seg, .git-chip).glass-ghost:active:not(
        :disabled,
        [aria-disabled='true'],
        [aria-pressed='true'],
        [data-why],
        [data-held-off]
      )
  ) {
    background-color: var(--pressed);
    box-shadow: none;
  }
  @media (forced-colors: active) {
    .badge,
    .pill {
      outline: 1px solid CanvasText;
    }
  }
</style>
