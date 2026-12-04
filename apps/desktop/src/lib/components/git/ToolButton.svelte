<script lang="ts">
  // A Git tool: an icon, its name and what it will do (and its keys) in its tooltip, the reason in
  // it while it cannot run. 30 px in a head, 26 among the 26 px controls of the Changes panel's row.
  // The one tool that is due (`word`) says it in words with its count beside the icon ("Push ↑2");
  // an icon may have its number beside it too (`count`, the panel's Push: "⤒ 2", its arrow the icon's,
  // the words in its tooltip). While its operation runs a
  // spinner stands in the icon's place and a click stops it. A count of another kind (Find's
  // conditions) stands at the icon's corner (`badge`). No colour says that something is due.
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
    icon: IconComponent;
    /** Its name. */
    label: string;
    /** What it will do. */
    tip: string;
    keys?: readonly string[];
    /**
     * It is the action that is due: its name beside the icon, then its count, a filled button
     * (`primary`) or, where another one is the view's main action, a `quiet` one.
     */
    word?: { look: 'primary' | 'quiet'; count?: Count };
    /** Beside the icon of one without words: how many it sends or brings. */
    count?: Count;
    /** 26 px, among 26 px controls. */
    small?: boolean;
    why?: string;
    disabled?: boolean;
    running?: boolean;
    /** A count at the icon's corner; none at 0. */
    badge?: number;
    /** What it opens is open: it is pressed. */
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
    count,
    small = false,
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
    'data-measure': small ? 'git-panel-tool' : 'git-tool',
  });

  function press(event: MouseEvent & { currentTarget: HTMLButtonElement }) {
    if (!cancels) onclick(event);
    // The second half of a double-click that started it stops nothing.
    else if (event.detail <= 1) oncancel?.();
  }
</script>

{#snippet glyph()}
  <span class="relative grid size-4 shrink-0 place-items-center">
    {#if running}<Spinner />{:else}<Icon size={16} />{/if}
    {#if badge > 0}<span class="badge text-caption tabular-nums" aria-hidden="true" data-git-tool-badge>
        {badge}
      </span>{/if}
  </span>
{/snippet}

<!-- In the colour of the words beside it: the count is what is due, not a state of its own. After a
     word its arrow says which way ("Push ↑2"); after an icon, whose arrow says it, the number alone. -->
{#snippet counted(c: Count, arrow: boolean)}
  <span class="inline-flex gap-0.5 tabular-nums" aria-hidden="true" data-git-tool-count={c.way}>
    {#if arrow}<span>{c.way === 'push' ? '↑' : '↓'}</span>{/if}<span>{c.n}</span>
  </span>
{/snippet}

<Tip text={says.text} note={says.note} keys={cancels ? undefined : keys} off={why !== undefined && !running}>
  {#snippet children({ props })}
    {#if word}
      <Button
        bind:ref
        {...rest}
        {...props}
        {...shared}
        variant={word.look}
        size="strip"
        leading={glyph}
        class={className}
        onclick={press}
        data-git-due
        data-measure="git-due"
      >
        <span>{label}</span>
        {#if word.count && word.count.n > 0}{@render counted(word.count, true)}{/if}
      </Button>
    {:else}
      <Pressable
        bind:ref
        {...rest}
        {...props}
        {...shared}
        pressed={on}
        class={cn(
          'inline-flex shrink-0 items-center justify-center gap-1 rounded-md text-label over:bg-hover over:text-fg down:veil-pressed glass-ghost',
          small ? 'h-[26px] min-w-[26px]' : 'h-[30px] min-w-[30px]',
          count && count.n > 0 && 'pr-2 pl-1.5',
          on ? 'bg-selected text-fg over:bg-selected' : 'text-muted',
          className,
        )}
        onclick={press}
      >
        {@render glyph()}
        {#if count && count.n > 0}{@render counted(count, false)}{/if}
      </Pressable>
    {/if}
  {/snippet}
</Tip>

<style>
  /* At the icon's corner, inside the 30 px button's own rounded box: the button stands 2 px in a
     plate of tools whose corner it shares (8 round in 10), so a count that ran out to the button's
     edge would lie on the plate's rim. */
  .badge {
    position: absolute;
    top: -5px;
    right: -6px;
    min-width: 15px;
    height: 15px;
    padding: 0 3px;
    border-radius: 8px;
    background: var(--fg);
    color: var(--ground);
    font-weight: 600;
    line-height: 15px;
    text-align: center;
  }
  @media (forced-colors: active) {
    .badge {
      outline: 1px solid CanvasText;
    }
  }
</style>
