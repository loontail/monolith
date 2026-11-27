<script lang="ts">
  // A divider of the conversation: the context was compacted, the chat goes on in another account,
  // its history is a parent's up to here, a summary of it started another chat, or a summary of
  // another chat started this one.
  import { Button, Divider, ErrorState, LoadingState, Pressable } from '$lib/components/ui';
  import { formatStamp } from '$lib/chat/format';
  import type { DividerData } from '$lib/chat/turns';
  import { i18n } from '$lib/i18n/index.svelte';
  import { plainTitle } from '$lib/layout/title';
  import { staysInLog } from '../focus';

  interface Props {
    divider: DividerData;
    /** Opens a chat. */
    onOpen: (sessionId: string) => void;
    /** Takes the last move back. */
    onUndo?: (() => void) | undefined;
    /** The Undo runs: its button waits, a second click does nothing. */
    undoing?: boolean;
  }

  let { divider, onOpen, onUndo, undoing = false }: Props = $props();
  const t = i18n.t;

  let link = $derived(
    divider.kind === 'branched' || divider.kind === 'handedFrom'
      ? { id: divider.exists ? divider.sessionId : null, title: divider.title, at: divider.at }
      : divider.kind === 'handedOff'
        ? { id: divider.item.sessionId, title: divider.item.title, at: divider.item.at }
        : null,
  );
  const WORDS = {
    branched: 'divider.branched',
    handedOff: 'divider.handedOff',
    handedFrom: 'divider.handedFrom',
  } as const;
  // "Branched from {title}, 19:42": the words around the title, which is a link.
  let parts = $derived.by(() => {
    if (!link) return null;
    const kind = divider.kind === 'branched' || divider.kind === 'handedFrom' ? divider.kind : 'handedOff';
    const words = t(WORDS[kind], {
      title: '\u0000',
      time: formatStamp(link.at),
    });
    const [before = '', after = ''] = words.split('\u0000');
    return { before, after, title: plainTitle(link.title) || t('shell.tab.new') };
  });
</script>

<!-- No separator role: its words are read in the log, and Undo and the chats' links are controls,
     which a separator (whose children are presentational) may not hold. -->
<div data-divider={divider.kind}>
  {#if divider.kind === 'compacted'}
    <Divider label={t('divider.compacted')} />
  {:else if divider.kind === 'moved'}
    {@const words = t('divider.moved', { account: divider.item.to, time: formatStamp(divider.item.at) })}
    {#if divider.item.undoable && onUndo}
      <!-- While the move is unused: Undo after its words, between the lines. -->
      <div
        class="flex items-center gap-3.5 text-label text-muted before:h-px before:min-w-4 before:flex-1 before:bg-line after:h-px after:min-w-4 after:flex-1 after:bg-line"
        data-measure="chat-divider"
      >
        <span class="min-w-0 text-center wrap-anywhere">{words}</span>
        <Button
          variant="ghost"
          size="sm"
          busy={undoing}
          onclick={(e: MouseEvent) => {
            staysInLog(e);
            onUndo?.();
          }}
          data-undo-move
        >
          {t('divider.undo')}
        </Button>
      </div>
    {:else}
      <Divider label={words} data-measure="chat-divider" />
    {/if}
  {:else if divider.kind === 'parent'}
    {#if divider.error !== null}
      <ErrorState scale="row" text={t('divider.failed', { title: divider.title, reason: divider.error })} />
    {:else}
      <LoadingState scale="row" class="justify-center" />
    {/if}
  {:else if parts && link}
    {@const target = link.id}
    <div
      class="flex items-center gap-3.5 text-label text-muted before:h-px before:min-w-4 before:flex-1 before:bg-line after:h-px after:min-w-4 after:flex-1 after:bg-line"
    >
      <span class="min-w-0 text-center wrap-anywhere">
        {parts.before}{#if target !== null}<Pressable
            class="inline rounded-xs text-fg underline decoration-muted underline-offset-3"
            onclick={() => onOpen(target)}
          >
            {parts.title}
          </Pressable>{:else}{parts.title}{/if}{parts.after}
      </span>
    </div>
  {/if}
</div>
