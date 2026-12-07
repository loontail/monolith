<script lang="ts">
  // The line under a message, at its left: its own facts (a thought's time and token estimate, an
  // answer's tokens and time), then Copy, and Fork under an answer that can be forked from. Copy and
  // Fork show under the pointer, and while a key is on them; under the chat's last message they
  // always stand. Under a text on the line of opened work it sits closer (`compact`), 24 px high
  // whether its 26 px buttons are there or not. A long chat draws many of these lines as it scrolls:
  // the buttons are made once the pointer or the keys first come to their message
  // (`data-message-group`), and stand from then on. A thought's facts are `quiet`: they show with its
  // buttons, under the pointer and while the keys are in the message. What waits for the pointer
  // keeps its room unseen (a screen reader reads it, the keys reach it): a line with nothing to show
  // at rest (quiet facts, or none, and buttons that wait) keeps its height, so nothing under the
  // message moves as the pointer passes over it.
  import { CopyButton, CutText, IconButton } from '$lib/components/ui';
  import { GitFork } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';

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
  }: Props = $props();
  const t = i18n.t;
  /** A button of the line, px (`sm`). */
  const BUTTON_PX = 26;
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
</script>

{#if meta || acts}
  <div
    class={cn(
      'flex items-center gap-0.5 text-label whitespace-nowrap text-faint tabular-nums',
      compact ? 'h-6' : 'mt-[3px] min-h-[26px]',
      hollow &&
        'opacity-0 group-hover/message:opacity-100 keys:group-focus-within/message:opacity-100 pointer-coarse:opacity-100',
    )}
    data-message-foot
    {@attach arm}
  >
    {#if meta}<CutText text={meta} class={cn('mr-1', live && 'text-muted')} data-message-meta />{/if}
    {#if acts}
      <!-- Unseen, not hidden: the keys still reach the buttons and show them. Their room is kept before
           they are made, so the line never grows under the pointer. -->
      <span
        class={cn(
          'flex shrink-0 items-center',
          !always &&
            !hollow &&
            'opacity-0 group-hover/message:opacity-100 pointer-coarse:opacity-100 focus-within:opacity-100',
        )}
        style:min-width="{BUTTON_PX * ((copy ? 1 : 0) + (onFork ? 1 : 0))}px"
        data-message-actions={always ? 'always' : 'hover'}
      >
        {#if copy && (always || armed)}
          <CopyButton text={copy} label={copyLabel ?? t('ui.copy')} size="sm" data-message-copy />
        {/if}
        {#if onFork && (always || armed)}
          <IconButton icon={GitFork} label={t('user.fork')} size="sm" onclick={onFork} data-message-fork />
        {/if}
      </span>
    {/if}
  </div>
{/if}
