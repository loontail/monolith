<script lang="ts">
  // The user's message: a quiet surface at the right (under glass a plate of the light), its files
  // above it. A long one is cut until it is asked for. What became of it stands under it: not sent,
  // or dropped by Stop.
  import { tick } from 'svelte';
  import { Button, ContextMenu, CutText, focusInstead, Pressable, Tip } from '$lib/components/ui';
  import { Copy, FileTypeIcon, GitFork } from '$lib/components/ui/icons';
  import { formatDateTime } from '$lib/chat/format';
  import { attachmentKey } from '$lib/chat/media';
  import type { UserItem } from '$lib/chat/timeline.svelte';
  import AttachmentImage from '$lib/components/chat/AttachmentImage.svelte';
  import { staysInLog } from '$lib/components/chat/focus';
  import { mediaViewer } from '$lib/components/chat/mediaViewer.svelte';
  import { chatPaths } from '$lib/components/chat/paths';
  import { i18n } from '$lib/i18n/index.svelte';
  import { copyText } from '$lib/workspace/external';

  interface Props {
    item: UserItem;
    /** The chat can fork from here. */
    onFork?: () => void;
    /** Sends it again, where it was not sent. */
    onRetry?: () => void;
  }

  let { item, onFork, onRetry }: Props = $props();
  const t = i18n.t;
  /** The chat whose media viewer a click on a picture opens. */
  const chatId = chatPaths()?.chatId ?? null;

  /** Lines shown before "Show all". */
  const LINES = 12;
  let text = $state<HTMLElement | null>(null);
  let bubble = $state<HTMLElement | null>(null);
  let cut = $state(false);
  let all = $state(false);

  /** "Show all" goes, and the keys go to the message it opened. */
  async function showAll(): Promise<void> {
    all = true;
    await tick();
    focusInstead(bubble);
  }

  $effect(() => {
    const el = text;
    if (!el || typeof ResizeObserver !== 'function') return;
    // Cut is what does not fit into its lines; while all of it shows nothing changes that.
    const look = () => {
      if (!all) cut = el.scrollHeight > el.clientHeight + 1;
    };
    const observer = new ResizeObserver(look);
    observer.observe(el);
    return () => observer.disconnect();
  });

  let when = $derived(formatDateTime(item.ts));
</script>

<!-- Alt+Up and Alt+Down focus the bubble, whose menu Shift+F10 opens; a message of files alone is
     focused as a whole. -->
<div
  class="flex flex-col items-end gap-2"
  role="article"
  aria-label={item.text || t('user.files')}
  tabindex="-1"
  data-message={item.text ? undefined : ''}
  data-user-message
>
  {#if item.attachments.length > 0}
    <div class="flex max-w-[78%] flex-wrap justify-end gap-2">
      {#each item.attachments as a, i (i)}
        {#if a.kind === 'image' && (a.url || a.image)}
          {@const key = attachmentKey(a)}
          <!-- A new message's local preview, else the thumbnail the runtime kept; a click shows it
               large among the chat's pictures. -->
          {#if chatId && key}
            {@const id = chatId}
            <Pressable
              class="overflow-hidden rounded-md"
              aria-label={t('user.attachment', { name: a.name })}
              onclick={(e: MouseEvent) => {
                e.stopPropagation();
                mediaViewer.show(id, key);
              }}
              data-attachment-open
            >
              <AttachmentImage
                image={a.image}
                url={a.url}
                alt={t('user.attachment', { name: a.name })}
                class="size-20 rounded-md"
              />
            </Pressable>
          {:else}
            <AttachmentImage
              image={a.image}
              url={a.url}
              alt={t('user.attachment', { name: a.name })}
              class="size-20 rounded-md"
            />
          {/if}
        {:else}
          <!-- Its name, whole in its tooltip while it is cut. -->
          <span
            class="inline-flex h-control-sm max-w-[260px] items-center gap-1.5 rounded-md bg-selected px-2 text-label forced-colors:outline forced-colors:-outline-offset-1"
          >
            <FileTypeIcon name={a.name} size={14} />
            <CutText text={a.name} tip class="max-w-[220px]" />
          </span>
        {/if}
      {/each}
    </div>
  {/if}
  {#if item.text}
    <ContextMenu.Root>
      <ContextMenu.Trigger>
        {#snippet child({ props })}
          <Tip text={when} side="left">
            {#snippet children({ props: tip })}
              <div
                bind:this={bubble}
                {...props}
                {...tip}
                class={[
                  // 40 on one line of 20, 10 over and under it. Under glass a plate of the light over
                  // the pane's frost; forced colours take its ground: a line round it keeps it a message
                  // of its own.
                  'max-w-[78%] rounded-lg bg-selected px-3.5 py-2.5 leading-name glass:[--selected:var(--message-veil)] forced-colors:outline forced-colors:-outline-offset-1 @max-[420px]/chat:max-w-[86%]',
                  item.pending && 'opacity-60',
                ]}
                tabindex="-1"
                data-message
                data-measure="bubble"
              >
                <!-- A fade over the last lines of a cut message. -->
                <div
                  bind:this={text}
                  class={[
                    'wrap-anywhere whitespace-pre-wrap select-text',
                    !all && 'overflow-hidden',
                    cut && !all && 'cut',
                  ]}
                  style={all ? undefined : `max-height: ${LINES * 1.25}rem`}
                >
                  {item.text}
                </div>
              </div>
            {/snippet}
          </Tip>
        {/snippet}
      </ContextMenu.Trigger>
      <ContextMenu.Content>
        <ContextMenu.Item icon={Copy} onselect={() => void copyText(item.text)}>
          {t('ui.copy')}
        </ContextMenu.Item>
        {#if onFork}
          <ContextMenu.Item icon={GitFork} onselect={onFork}>{t('user.fork')}</ContextMenu.Item>
        {/if}
      </ContextMenu.Content>
    </ContextMenu.Root>
    {#if cut && !all}
      <Button variant="ghost" size="sm" onclick={showAll} data-show-all>{t('ui.showAll')}</Button>
    {/if}
  {/if}
  {#if item.notSent}
    <p class="flex items-center gap-1.5 text-label text-error" role="status">
      {t('user.notSent')}
      {#if onRetry}
        {@const retry = onRetry}
        <Button
          variant="ghost"
          size="sm"
          onclick={(e: MouseEvent) => {
            // Sent again, it is no longer the message to send again.
            staysInLog(e);
            retry();
          }}
        >
          {t('line.retry')}
        </Button>
      {/if}
    </p>
  {:else if item.cancelled}
    <p class="text-label text-muted" role="status" data-cancelled>{t('user.cancelled')}</p>
  {/if}
</div>

<style>
  .cut {
    mask-image: linear-gradient(to bottom, black calc(100% - 3em), transparent);
  }
</style>
