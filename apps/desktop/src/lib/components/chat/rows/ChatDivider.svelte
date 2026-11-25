<script lang="ts">
  // A divider of the conversation: the context was compacted, the chat goes on in another account,
  // its CLI ran in a terminal until here, its history is a parent's up to here, or a summary of it
  // started another chat.
  import { Button, Divider, ErrorState, LoadingState, Pressable, Tip } from '$lib/components/ui';
  import { formatStamp } from '$lib/chat/format';
  import type { DividerData } from '$lib/chat/turns';
  import { i18n } from '$lib/i18n/index.svelte';
  import { plainTitle } from '$lib/layout/title';

  interface Props {
    divider: DividerData;
    /** Opens a chat. */
    onOpen: (sessionId: string) => void;
    /** Takes the last move back. */
    onUndo?: (() => void) | undefined;
  }

  let { divider, onOpen, onUndo }: Props = $props();
  const t = i18n.t;

  let link = $derived(
    divider.kind === 'branched'
      ? { id: divider.exists ? divider.sessionId : null, title: divider.title, at: divider.at }
      : divider.kind === 'handedOff'
        ? { id: divider.item.sessionId, title: divider.item.title, at: divider.item.at }
        : null,
  );
  // "Branched from {title}, 19:42": the words around the title, which is a link.
  let parts = $derived.by(() => {
    if (!link) return null;
    const words = t(divider.kind === 'branched' ? 'divider.branched' : 'divider.handedOff', {
      title: '\u0000',
      time: formatStamp(link.at),
    });
    const [before = '', after = ''] = words.split('\u0000');
    return { before, after, title: plainTitle(link.title) || t('shell.tab.new') };
  });
</script>

<div role="separator" aria-orientation="horizontal" data-divider={divider.kind}>
  {#if divider.kind === 'compacted'}
    <Divider label={t('divider.compacted')} />
  {:else if divider.kind === 'moved'}
    <div class="flex items-center gap-2">
      <Divider
        label={t('divider.moved', { account: divider.item.to, time: formatStamp(divider.item.at) })}
        data-measure="chat-divider"
      />
      {#if divider.item.undoable && onUndo}
        <Button variant="ghost" size="sm" onclick={onUndo} data-undo-move>{t('divider.undo')}</Button>
      {/if}
    </div>
  {:else if divider.kind === 'terminal'}
    <!-- What happened there is in the CLI's own history, not in this transcript (chat.md 2.14). -->
    <Tip text={t('divider.terminalHint', { agent: t('line.agent') })}>
      {#snippet children({ props })}
        <Divider
          {...props}
          label={t('divider.terminal', { time: formatStamp(divider.item.at) })}
          data-measure="chat-divider"
        />
      {/snippet}
    </Tip>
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
