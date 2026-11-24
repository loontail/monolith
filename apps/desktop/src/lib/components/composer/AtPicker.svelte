<script lang="ts">
  // The `@` file picker (W3-06b; cli-features D3): above the box, like the `/` menu, while
  // the word at the caret starts with `@`. It lists what the source found (the folder's
  // index, or one folder); picking inserts `@path` into the draft, a folder keeps the picker
  // open on its contents. Nothing is sent: the text in the box is what goes out with Send.
  import FileIcon from '@lucide/svelte/icons/file';
  import Folder from '@lucide/svelte/icons/folder';
  import type { MentionItem } from '$lib/chat/mentionSource';
  import { i18n } from '$lib/i18n/index.svelte';

  let {
    items,
    loading,
    active,
    listId,
    optionId,
    onHover,
    onPick,
  }: {
    items: MentionItem[];
    loading: boolean;
    active: number;
    listId: string;
    optionId: (i: number) => string;
    onHover: (i: number) => void;
    onPick: (item: MentionItem) => void;
  } = $props();
  const t = i18n.t;
</script>

<div class="mb-2 overflow-hidden rounded-md border border-line surface-card shadow-pop" data-at-picker>
  <p class="text-label px-3 pt-2.5 pb-1 text-faint" aria-hidden="true">{t('mention.title')}</p>
  {#if items.length === 0}
    <p class="px-3 pt-1 pb-3 text-base text-muted" role="status">
      {loading ? t('mention.searching') : t('mention.empty')}
    </p>
  {:else}
    <ul id={listId} class="max-h-56 overflow-y-auto p-1 pt-0" role="listbox" aria-label={t('mention.title')}>
      {#each items as item, i (item.path)}
        <li
          id={optionId(i)}
          role="option"
          tabindex="-1"
          aria-selected={i === active}
          class="flex min-h-8 w-full cursor-default items-center gap-2.5 rounded-sm px-2.5 py-1.5 text-left text-base text-nav aria-selected:bg-hover aria-selected:text-fg"
          data-mention={item.path}
          onmouseenter={() => onHover(i)}
          onmousedown={(e) => e.preventDefault()}
          onclick={() => onPick(item)}
          onkeydown={() => {}}
        >
          {#if item.isDir}<Folder class="size-3.5 shrink-0 text-faint" />{:else}<FileIcon
              class="size-3.5 shrink-0 text-faint"
            />{/if}
          <span class="min-w-0 truncate font-mono text-code">{item.path}</span>
          {#if item.isDir}<span class="shrink-0 text-caption text-faint">{t('mention.folder')}</span>{/if}
        </li>
      {/each}
    </ul>
  {/if}
  <p class="border-t border-line px-3 py-1.5 text-caption text-faint">{t('mention.hint')}</p>
</div>
