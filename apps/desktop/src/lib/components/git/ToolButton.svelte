<script lang="ts">
  // A Git tool of the graph's head: its icon alone, 32 square, a ghost (a veil under the pointer, the
  // chosen plate while what it opens shows); its name, what it will do and its keys in its tooltip,
  // the reason there while it cannot run. Pull's and Push's counts, and Filters' and Find's, are a
  // small pill over the icon's top right corner, the icon cut round it; the one sync action that is
  // due has its pill in ink, the others the strong line's quiet ground. While its operation runs a
  // spinner stands in the icon's place and a click stops it.
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { iconButton, Pressable, Spinner, Tip, type IconComponent } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';

  interface Count {
    way: 'push' | 'pull';
    n: number;
  }

  interface Props extends Omit<HTMLButtonAttributes, 'id' | 'onclick' | 'disabled' | 'children'> {
    ref?: HTMLButtonElement | null;
    /** The tool (`data-git-tool`). */
    id: string;
    icon: IconComponent;
    /** Its name. */
    label: string;
    /** What it will do. */
    tip: string;
    keys?: readonly string[];
    /** How many it sends or brings. */
    count?: Count;
    /** It is the sync action that is due: its count in ink, a dot of ink without one. */
    due?: boolean;
    /** A count of another kind (Filters' branches in Solo, Find's conditions); none at 0. */
    badge?: number;
    why?: string;
    disabled?: boolean;
    running?: boolean;
    /** What it opens shows: it is latched on. */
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
    count,
    due = false,
    badge = 0,
    why,
    disabled = false,
    running = false,
    on,
    onclick,
    oncancel,
    class: className,
    ...rest
  }: Props = $props();

  const t = i18n.t;
  let cancels = $derived(running && oncancel !== undefined);
  /** The pill over the icon's corner: what it sends or brings, else a count of another kind. */
  let pill = $derived(
    running
      ? null
      : count && count.n > 0
        ? { n: count.n, attrs: { 'data-git-tool-count': count.way } }
        : badge > 0
          ? { n: badge, attrs: { 'data-git-tool-badge': '' } }
          : null,
  );
  /** Due with no number (a branch to make on its remote, Publish): a dot of ink. */
  let dot = $derived(due && pill === null && !running);
  /**
   * The tooltip: what it will do where that names it ("Fetch from origin"); else its name, and what
   * it will do after it, quieter ("Push  2 commits to push to origin/main").
   */
  let says = $derived.by((): { text: string; note?: string } => {
    if (cancels) return { text: t('git.cancel') };
    if (tip === '' || tip.toLowerCase().startsWith(label.toLowerCase())) return { text: tip || label };
    return { text: label, note: tip };
  });

  function press(event: MouseEvent & { currentTarget: HTMLButtonElement }) {
    if (!cancels) onclick(event);
    // The second half of a double-click that started it stops nothing.
    else if (event.detail <= 1) oncancel?.();
  }
</script>

<Tip text={says.text} note={says.note} keys={cancels ? undefined : keys} off={why !== undefined && !running}>
  {#snippet children({ props })}
    <Pressable
      bind:ref
      {...rest}
      {...props}
      disabled={disabled && !running}
      why={running ? undefined : why}
      busy={running && !cancels}
      pressed={on}
      aria-label={cancels ? `${label}: ${t('git.cancel')}` : label}
      class={cn(
        iconButton({ size: 'lg', variant: 'ghost', corner: 'nested' }),
        'relative aria-pressed:bg-selected aria-pressed:text-fg aria-pressed:over:bg-selected',
        className,
      )}
      onclick={press}
      data-git-tool={id}
      data-git-due={due ? '' : undefined}
      data-measure="git-tool"
    >
      <span class="glyph relative grid size-4 place-items-center" data-badged={pill || dot ? '' : undefined}>
        {#if running}<Spinner />{:else}<Icon size={16} />{/if}
        {#if pill}
          <span class="badge tabular-nums" class:ink={due} aria-hidden="true" {...pill.attrs}>{pill.n}</span>
        {:else if dot}
          <span class="dot" aria-hidden="true" data-git-tool-dot></span>
        {/if}
      </span>
    </Pressable>
  {/snippet}
</Tip>

<style>
  /* A count over the icon's top right corner, 14 high, its middle 2 px under the icon's top at its
     right edge, out of the flow, so it comes and goes with no change of the button; the icon under
     it cut round it, 2 px clear, so the two read apart. Quiet, the strong line's ground under the
     words' colour; due, the ink under its own words. Off, the ground and words of what is off. */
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
    background: var(--line-strong);
    color: var(--fg);
    font-size: var(--fs-caption);
    font-weight: var(--weight-semibold);
    line-height: var(--lh-badge);
    pointer-events: none;
  }
  /* Due with no number: a dot of ink where the pill's middle would be. */
  .dot {
    position: absolute;
    top: -1px;
    left: 13px;
    width: 6px;
    height: 6px;
    border-radius: 3px;
    background: var(--primary);
    pointer-events: none;
  }
  .glyph[data-badged]:has(> .dot) > :global(svg) {
    mask-image: radial-gradient(circle at 16px 2px, transparent 5px, black 5.5px);
  }
  .badge.ink {
    background: var(--primary);
    color: var(--on-primary);
  }
  :global(:is(:disabled, [aria-disabled='true'])) .badge {
    background: var(--fill-disabled);
    color: var(--fg-disabled);
  }
  :global(:is(:disabled, [aria-disabled='true'])) .dot {
    background: var(--fg-disabled);
  }
  @media (forced-colors: active) {
    .badge {
      outline: 1px solid CanvasText;
    }
    .dot {
      background: CanvasText;
    }
  }
</style>
