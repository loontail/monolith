<script lang="ts">
  // The line under a message, at its left: its own facts (a thought's time and token estimate, an
  // answer's tokens and time), then Copy, and Fork under an answer that can be forked from. Copy and
  // Fork show under the pointer, and while a key is on them; under the chat's last message they always
  // stand. At the right a turn's end says what the turn took. A long chat draws many of these lines
  // as it scrolls: the buttons are made once the pointer or the keys first come to their message
  // (`data-message-group`), and stand from then on.
  import { CopyButton, IconButton } from '$lib/components/ui';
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
    /** What the turn took, at the right. */
    turn?: string;
  }

  let { meta, live = false, copy, copyLabel, onFork, always = false, turn = '' }: Props = $props();
  const t = i18n.t;
  let acts = $derived(!live && (copy !== undefined || onFork !== undefined));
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

{#if meta || acts || turn}
  <div
    class="mt-[3px] flex min-h-[26px] items-center gap-0.5 text-label whitespace-nowrap text-faint tabular-nums"
    data-message-foot
    {@attach arm}
  >
    {#if meta}<span class={cn('mr-1 min-w-0 truncate', live && 'text-muted')} data-message-meta>
        {meta}
      </span>{/if}
    {#if acts}
      <!-- Hidden by its opacity, not its visibility: the keys still reach the buttons and show them. -->
      <span
        class={cn(
          'flex items-center',
          !always &&
            'opacity-0 group-hover/message:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100',
        )}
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
    {#if turn}<span class="ml-auto pl-3 text-muted" data-turn-spent>{turn}</span>{/if}
  </div>
{/if}
