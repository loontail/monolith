<script lang="ts">
  // The line under a message, at its left: its own facts (a thought's time and token estimate, an
  // answer's tokens and time), then Copy, and Fork under an answer that can be forked from. Copy and
  // Fork show under the pointer, and while a key is on them, right after the facts, over the line
  // (no part of it, so nothing in it moves or is cut again as they come); under the chat's last
  // message they always stand, in the line. Under a text on the line of opened work it sits closer
  // (`compact`), 24 px high whether its 26 px buttons are there or not. A long chat draws many of
  // these lines as it scrolls: the buttons are made once the pointer or the keys first come to their
  // message (`data-message-group`), and stand from then on. A thought's facts are `quiet`: they show
  // with its buttons, under the pointer and while the keys are on the message itself or on a button.
  // A line with nothing to show at rest (quiet facts, or none, and buttons that wait for the pointer)
  // is no line at all: under the pointer and the keys it stands over the message's last line, at its
  // end, and the words it stands over fade out before it where they reach it (its width is `over`,
  // their `fade-under`'s `--over`), so the message never grows and nothing under it moves; a press on
  // its facts reaches the words under them. Until then what waits for the pointer is clipped away: a
  // screen reader still reads it, the keys reach it and show it.
  import { CopyButton, CutText, IconButton } from '@monolith/design-system';
  import { GitFork } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '@monolith/design-system/utils';

  interface Props {
    /** Its facts, '' for none. */
    meta: string;
    /** It still grows (a thought that streams): the facts in a stronger colour, no actions yet. */
    live?: boolean;
    /** What Copy copies; undefined: no Copy. */
    copy?: () => string;
    copyLabel?: string;
    onFork?: () => void;
    /** The chat's last message: its actions stand without the pointer. */
    always?: boolean;
    /** Under a text on the line of opened work: closer under it. */
    compact?: boolean;
    /** Its facts show only under the pointer and while the keys are in the message. */
    quiet?: boolean;
    /**
     * How wide it stands over the message's last line, px, where it has nothing to show at rest (0
     * otherwise): how far from that line's end the words under it fade out (`--over`).
     */
    over?: number;
  }

  let {
    meta,
    live = false,
    copy,
    copyLabel,
    onFork,
    always = false,
    compact = false,
    quiet = false,
    over = $bindable(0),
  }: Props = $props();
  const t = i18n.t;
  let acts = $derived(!live && (copy !== undefined || onFork !== undefined));
  /** Nothing of it shows at rest: the whole line waits for the pointer or the keys. */
  let hollow = $derived(!always && (meta === '' || quiet));
  let armed = $state(false);

  /** The pointer or the keys came to the message: its buttons are made. */
  function arm(node: HTMLElement): () => void {
    const group = node.closest('[data-message-group]') ?? node;
    // A row the list drew again under a pointer that stands still hears it move.
    const kinds = ['pointerenter', 'pointermove', 'focusin'] as const;
    const off = () => kinds.forEach((kind) => group.removeEventListener(kind, on));
    const on = () => {
      armed = true;
      off();
    };
    kinds.forEach((kind) => group.addEventListener(kind, on));
    return off;
  }

  /**
   * How wide it stands over the last line, as the engine lays it out: from what the observer is told,
   * never read from the page, so a chat kept unseen behind another tab is never laid out for it.
   */
  function measure(node: HTMLElement): () => void {
    const observer = new ResizeObserver(([entry]) => {
      if (entry) over = entry.borderBoxSize[0]?.inlineSize ?? entry.contentRect.width;
    });
    observer.observe(node);
    return () => observer.disconnect();
  }
</script>

{#snippet buttons()}
  {#if copy && (always || armed)}
    <CopyButton text={copy} label={copyLabel ?? t('ui.copy')} size="sm" data-message-copy />
  {/if}
  {#if onFork && (always || armed)}
    <IconButton icon={GitFork} label={t('user.fork')} size="sm" onclick={onFork} data-message-fork />
  {/if}
{/snippet}

{#if hollow && (meta || acts)}
  <!-- No line of its own: it stands over the message's last line, at its end, as high as that line,
       clipped away until the pointer comes to the message, or the keys to the message itself or to
       its buttons (a touch screen shows it); not while the keys are on a link in its words, which
       stays whole then. Only its buttons take the pointer: a press on its facts is one on the words
       under them. -->
  <div class="relative h-0">
    <div
      class="pointer-events-none absolute right-0 bottom-0 flex h-[calc(var(--fs-base)*1.5)] items-center gap-0.5 text-label whitespace-nowrap text-faint tabular-nums [clip-path:inset(50%)] group-hover/message:[clip-path:none] keys:group-has-[[data-message]:focus]/message:[clip-path:none] keys:focus-within:[clip-path:none] pointer-coarse:[clip-path:none]"
      data-message-foot
      {@attach arm}
      {@attach measure}
    >
      {#if meta}<CutText text={meta} class={cn('mr-1', live && 'text-muted')} data-message-meta />{/if}
      {#if acts}
        <span class="pointer-events-auto flex shrink-0 items-center" data-message-actions="hover">
          {@render buttons()}
        </span>
      {/if}
    </div>
  </div>
{:else if meta || acts}
  <div
    class={cn(
      'flex items-center gap-0.5 text-label whitespace-nowrap text-faint tabular-nums',
      compact ? 'h-6' : 'mt-1 min-h-control-sm',
    )}
    data-message-foot
    {@attach arm}
  >
    {#if always}
      {#if meta}<CutText text={meta} class={cn('mr-1', live && 'text-muted')} data-message-meta />{/if}
      {#if acts}
        <span class="flex items-center" data-message-actions="always">{@render buttons()}</span>
      {/if}
    {:else}
      <!-- Its facts; Copy and Fork right after them, where they would stand in the line, but over it:
           clipped away until the pointer comes to the message or a key to them. -->
      <span class="relative flex min-w-0 items-center self-stretch">
        <CutText text={meta} class={cn('mr-1', live && 'text-muted')} data-message-meta />
        {#if acts}
          <span
            class="absolute inset-y-0 left-full ml-0.5 flex items-center [clip-path:inset(50%)] group-hover/message:[clip-path:none] focus-within:[clip-path:none] pointer-coarse:[clip-path:none]"
            data-message-actions="hover"
          >
            {@render buttons()}
          </span>
        {/if}
      </span>
    {/if}
  </div>
{/if}
