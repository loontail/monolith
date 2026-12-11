<script lang="ts">
  // A divider of the conversation: the context was compacted, the chat goes on in another account,
  // its history is a parent's up to here (it forked), a summary of it started another chat, or a
  // summary of another chat started this one. Each but the first is one centred line between the
  // rules: the fork's sign, the words, a chat's title as a quiet link cut to fit, the time.
  import { Button, CutText, Divider, ErrorState, LoadingState, Pressable } from '@monolith/design-system';
  import { GitFork } from '@monolith/design-system/icons';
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
      time: WORDS[kind].time ? link.at : null,
      fork: kind === 'branched',
    };
  });

  /** A divider with words: one centred line between the rules. */
  const LINE =
    'flex items-center gap-3.5 text-label text-muted before:h-px before:min-w-4 before:flex-1 before:bg-line after:h-px after:min-w-4 after:flex-1 after:bg-line';
</script>

<!-- A divider's time: after a dot, fainter than its words; the dot as far from the time as from the
     words before it. -->
{#snippet time(at: number)}
  <span class="flex shrink-0 items-center gap-1.5 text-faint" data-divider-time>
    <span aria-hidden="true">·</span>
    <span>{formatStamp(at)}</span>
  </span>
{/snippet}

<!-- No separator role: its words are read in the log, and Undo and the chats' links are controls,
     which a separator (whose children are presentational) may not hold. -->
<div data-divider={divider.kind}>
  {#if divider.kind === 'compacted'}
    <Divider label={t('divider.compacted')} />
  {:else if divider.kind === 'moved'}
    <!-- The words, the time, and while the move is unused its Undo, between the lines. -->
    <div class={LINE} data-measure="chat-divider">
      <span class="flex min-w-0 items-center gap-1.5">
        <span class="min-w-0 text-center wrap-anywhere">
          {t('divider.moved', { account: divider.item.to })}
        </span>
        {@render time(divider.item.at)}
      </span>
      {#if divider.item.undoable && onUndo}
        <!-- Its word stands as far from the time and from the rule as the words from the other
             rule: its padding reaches into the gaps. -->
        <Button
          variant="ghost"
          size="sm"
          busy={undoing}
          class="-mx-2.5"
          onclick={(e: MouseEvent) => {
            staysInLog(e);
            onUndo?.();
          }}
          data-undo-move
        >
          {t('divider.undo')}
        </Button>
      {/if}
    </div>
  {:else if divider.kind === 'parent'}
    {#if divider.error !== null}
      <ErrorState scale="row" text={t('divider.failed', { title: divider.title, reason: divider.error })} />
    {:else}
      <LoadingState scale="row" class="justify-center" />
    {/if}
  {:else if parts && link}
    {@const target = link.id}
    <!-- The words and the time never wrap; the title gives way, whole in its tooltip. -->
    <div class={LINE} data-measure="chat-divider">
      <span class="flex max-w-[min(100%,46em)] min-w-0 items-center gap-1.5 whitespace-nowrap">
        {#if parts.fork}<GitFork size={12} class="shrink-0 text-faint" />{/if}
        {#if parts.before}<span class="shrink-0">{parts.before}</span>{/if}
        {#if target !== null}
          <Pressable class="link min-w-0 rounded-xs" onclick={() => onOpen(target)} data-divider-link>
            <CutText text={parts.title} tip />
          </Pressable>
        {:else}
          <CutText text={parts.title} tip />
        {/if}
        {#if parts.after}<span class="shrink-0">{parts.after}</span>{/if}
        {#if parts.time !== null}{@render time(parts.time)}{/if}
      </span>
    </div>
  {/if}
</div>
