<script lang="ts">
  // A Git tool: its icon, and where its head has room its name beside it (`words`), a ghost that is a
  // plate under the pointer and sinks while pressed or latched on (`on`); one button whether it says
  // its name or not, 30 px in a head. Its name and what it will do (and its keys) in its tooltip, the
  // reason in it while it cannot run. The one tool that is due (`word`) is a filled button, or a
  // quieter one where another is the view's main action, its name and its count ("Push ↑2"), or, with
  // no room for words, its icon and its count. Pull and Push keep their count when not due as well:
  // after their name ("Pull ↓1"), or beside their icon, whose arrow says which way ("⤓ 1"). While its
  // operation runs a spinner stands in the icon's place and a click stops it. A count of another kind
  // (Find's conditions) is a pill over the icon's top right corner (`badge`), so that it comes and
  // goes with no change of the button's width, nor of the head's. No colour says that something is
  // due.
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { Button, Spinner, Tip, type IconComponent } from '$lib/components/ui';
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
    icon: IconComponent;
    /** Its name. */
    label: string;
    /** What it will do. */
    tip: string;
    keys?: readonly string[];
    /**
     * It is the action that is due: a filled button (`primary`) or, where another one is the view's
     * main action, a `quiet` one, its count after its name.
     */
    word?: { look: 'primary' | 'quiet'; count?: Count };
    /** Its name beside its icon; by default only the one that is due has it. */
    words?: boolean;
    /** How many it sends or brings, after its name or beside its icon. */
    count?: Count;
    why?: string;
    disabled?: boolean;
    running?: boolean;
    /** A count over the icon's corner, in a pill; none at 0. */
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
    icon: Icon,
    label,
    tip,
    keys,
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
  let cancels = $derived(running && oncancel !== undefined);
  let named = $derived(words ?? word !== undefined);
  /** What it sends or brings: the due one's, else its own. */
  let counted = $derived(word ? word.count : count);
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
  });
  /**
   * Its box in a head, one button whatever it says, so that one the head names or not as its room
   * changes keeps its place in the focus and under the pointer: 32 high and 8 round, as the first
   * and the last stand in the island's corners (`Bar` `tools`); with its name the icon 8 px in, the
   * words 10 px from its end, 6 between; an icon alone 32 square; an icon and a number 6 and 8 in.
   * Under glass it has no border and its padding takes the pixel.
   */
  let box = $derived(
    named
      ? 'gap-1.5 pr-[9px] pl-[7px] glass:pr-2.5 glass:pl-2'
      : counted && counted.n > 0
        ? 'gap-1 pr-[7px] pl-[5px] glass:pr-2 glass:pl-1.5'
        : 'w-8 px-0 glass:px-0',
  );

  function press(event: MouseEvent & { currentTarget: HTMLButtonElement }) {
    if (!cancels) onclick(event);
    // The second half of a double-click that started it stops nothing.
    else if (event.detail <= 1) oncancel?.();
  }
</script>

{#snippet glyph()}
  <span class="glyph relative grid size-4 shrink-0 place-items-center" data-badged={badge > 0 || undefined}>
    {#if running}<Spinner />{:else}<Icon size={16} />{/if}
    {#if badge > 0}<span class="badge tabular-nums" aria-hidden="true" data-git-tool-badge>{badge}</span>{/if}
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

{#snippet after()}
  {#if named}<span>{label}</span>{/if}
  {@render number(counted)}
{/snippet}

<Tip text={says.text} note={says.note} keys={cancels ? undefined : keys} off={why !== undefined && !running}>
  {#snippet children({ props })}
    <Button
      bind:ref
      {...rest}
      {...props}
      {...shared}
      variant={word?.look ?? 'ghost'}
      size="head"
      corner="nested"
      pressed={word ? undefined : on}
      leading={glyph}
      class={cn(box, className)}
      onclick={press}
      data-git-due={word ? '' : undefined}
      data-measure={word ? 'git-due' : named ? 'git-tool-word' : 'git-tool'}
    >
      {@render after()}
    </Button>
  {/snippet}
</Tip>

<style>
  /* Find's count over its icon's top right corner, 14 high, its middle 2 px under the icon's top at
     its right edge: a pill of the words' ground on their colour, out of the flow; the icon under it
     cut round it, 2 px clear, so the two read apart. */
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
  @media (forced-colors: active) {
    .badge {
      outline: 1px solid CanvasText;
    }
  }
</style>
