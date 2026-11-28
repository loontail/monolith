<script lang="ts">
  // A divider of the conversation: the context was compacted, the chat goes on in another account,
  // its history is a parent's up to here (it forked), a summary of it started another chat, or a
  // summary of another chat started this one. Those that name a chat are one centred line between
  // the rules: the fork's sign, the words, the chat's title as a quiet link cut to fit, the time.
  import { Button, Divider, ErrorState, fullText, LoadingState, Pressable } from '$lib/components/ui';
  import { GitFork } from '$lib/components/ui/icons';
  import { formatStamp } from '$lib/chat/format';
  import type { DividerData } from '$lib/chat/turns';
  import { i18n } from '$lib/i18n/index.svelte';
  import { plainTitle } from '$lib/layout/title';
  import { staysInLog } from '../focus';

  interface Props {
    divider: DividerData;
    /** Opens a chat. */
    onOpen: (sessionId: string) => void;
    /** The name a chat goes by in the window (a fork's "Fork of …"); null: the window has no such chat. */
    name?: (sessionId: string) => string | null;
    /** Takes the last move back. */
    onUndo?: (() => void) | undefined;
    /** The Undo runs: its button waits, a second click does nothing. */
    undoing?: boolean;
  }

  let { divider, onOpen, name = () => null, onUndo, undoing = false }: Props = $props();
  const t = i18n.t;

  let link = $derived(
    divider.kind === 'branched' || divider.kind === 'handedFrom'
      ? { id: divider.exists ? divider.sessionId : null, title: divider.title, at: divider.at }
      : divider.kind === 'handedOff'
        ? { id: divider.item.sessionId, title: divider.item.title, at: divider.item.at }
        : null,
  );
  /** The words of each, and whether its time stands after them. */
  const WORDS = {
    branched: { key: 'divider.forked', time: true },
    handedOff: { key: 'divider.handedOff', time: true },
    handedFrom: { key: 'divider.handedFrom', time: false },
  } as const;
  // "Forked from {title}": the words around the title, which is a link; then "· 19:42".
  let parts = $derived.by(() => {
    if (!link) return null;
    const kind = divider.kind === 'branched' || divider.kind === 'handedFrom' ? divider.kind : 'handedOff';
    const [before = '', after = ''] = t(WORDS[kind].key, { title: '\u0000' }).split('\u0000');
    // A chat the window still has goes by the name its row has; one that is gone, by the title it had.
    const known = link.id === null ? null : name(link.id);
    return {
      before: before.trimEnd(),
      after: after.trimStart(),
      title: known || plainTitle(link.title) || t('shell.tab.new'),
      time: WORDS[kind].time ? formatStamp(link.at) : null,
      fork: kind === 'branched',
    };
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
    <!-- The words and the time never wrap; the title gives way, whole in its tooltip. -->
    <div
      class="flex items-center gap-3.5 text-label text-muted before:h-px before:min-w-4 before:flex-1 before:bg-line after:h-px after:min-w-4 after:flex-1 after:bg-line"
      data-measure="chat-divider"
    >
      <span class="flex max-w-[min(100%,36rem)] min-w-0 items-center gap-1.5 whitespace-nowrap">
        {#if parts.fork}<GitFork size={13} class="shrink-0 text-faint" />{/if}
        {#if parts.before}<span class="shrink-0">{parts.before}</span>{/if}
        {#if target !== null}
          <Pressable
            class="min-w-0 rounded-xs text-fg decoration-muted underline-offset-3 hover:underline"
            onclick={() => onOpen(target)}
            data-divider-link
          >
            <span class="block truncate" use:fullText>{parts.title}</span>
          </Pressable>
        {:else}
          <span class="min-w-0 truncate" use:fullText>{parts.title}</span>
        {/if}
        {#if parts.after}<span class="shrink-0">{parts.after}</span>{/if}
        {#if parts.time}
          <span class="shrink-0 text-faint" data-divider-time>
            <span aria-hidden="true">·</span>
            {parts.time}
          </span>
        {/if}
      </span>
    </div>
  {/if}
</div>
