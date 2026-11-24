<script lang="ts">
  // The draft's attachments (W2-07a, W3-06b): an image as its thumbnail; a PDF or a text
  // file as a chip with its name, size and how it is sent ("PDF, sent as a document"), so
  // the chip shows exactly what goes out. Each has its remove button.
  import FileText from '@lucide/svelte/icons/file-text';
  import X from '@lucide/svelte/icons/x';
  import { formatBytes, type DraftAttachment } from '$lib/chat/composer';
  import { kindOf } from '$lib/chat/drafts';
  import { i18n } from '$lib/i18n/index.svelte';

  let { attachments, onRemove }: { attachments: DraftAttachment[]; onRemove?: (id: string) => void } =
    $props();
  const t = i18n.t;
</script>

<div class="flex flex-wrap gap-2 px-3.5 pt-3.5" data-draft-attachments={attachments.length}>
  {#each attachments as a (a.id)}
    {@const kind = kindOf(a)}
    {@const how = t(
      kind === 'pdf' ? 'attachDoc.pdf' : kind === 'text' ? 'attachDoc.text' : 'attachDoc.image',
    )}
    <div class="group/att relative" data-draft-kind={kind}>
      {#if kind === 'image' && a.url}
        <img
          src={a.url}
          alt={a.name}
          title={t('attachDoc.tip', { name: a.name, size: formatBytes(a.size), kind: how })}
          class="size-16 rounded-xl border border-border object-cover"
        />
      {:else}
        <div
          class="flex h-16 max-w-60 items-center gap-2.5 rounded-xl border border-border bg-bubble px-3"
          title={t('attachDoc.tip', { name: a.name, size: formatBytes(a.size), kind: how })}
        >
          <FileText class="size-5 shrink-0 text-muted-foreground" />
          <span class="flex min-w-0 flex-col">
            <span class="truncate text-[12.5px] text-foreground">{a.name}</span>
            <span class="truncate text-[11.5px] text-faint">{formatBytes(a.size)} · {how}</span>
          </span>
        </div>
      {/if}
      <button
        type="button"
        class="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full border border-border-strong bg-popover text-muted-foreground shadow-sm transition-colors hover:text-foreground"
        aria-label={t('composer.removeAttachment', { name: a.name })}
        onclick={() => onRemove?.(a.id)}
      >
        <X class="size-3" />
      </button>
    </div>
  {/each}
</div>
