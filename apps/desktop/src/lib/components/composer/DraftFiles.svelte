<script lang="ts">
  // The files of a draft (docs/design/redesign/chat.md 2.9), above its text: a picture as itself,
  // 64 px; a PDF or a text file as a chip with its name and size. Each has its close button on its
  // corner. The tooltip says how it is sent.
  import { IconButton, Tip } from '$lib/components/ui';
  import { File, X } from '$lib/components/ui/icons';
  import { formatBytes, type DraftAttachment } from '$lib/chat/composer';
  import { kindOf } from '$lib/chat/drafts';
  import { i18n } from '$lib/i18n/index.svelte';

  let {
    files,
    disabled = false,
    onremove,
  }: {
    files: readonly DraftAttachment[];
    disabled?: boolean;
    onremove: (id: string) => void;
  } = $props();

  const t = i18n.t;
  const HOW = { image: 'attachDoc.image', pdf: 'attachDoc.pdf', text: 'attachDoc.text' } as const;
</script>

<ul class="flex flex-wrap gap-2" aria-label={t('composer.files')} data-draft-files={files.length}>
  {#each files as file (file.id)}
    {@const kind = kindOf(file)}
    <li class="relative" data-draft-kind={kind}>
      <Tip text={t('attachDoc.tip', { name: file.name, size: formatBytes(file.size), kind: t(HOW[kind]) })}>
        {#snippet children({ props })}
          {#if kind === 'image' && file.url}
            <img
              {...props}
              src={file.url}
              alt={file.name}
              class="block size-16 rounded-lg border border-line object-cover"
            />
          {:else}
            <span
              {...props}
              class="flex h-[30px] items-center gap-2 rounded-md border border-line px-2.5 pr-3"
              role="img"
              aria-label={file.name}
            >
              <File size={15} class="shrink-0 text-muted" />
              <span class="max-w-[180px] truncate">{file.name}</span>
              <span class="shrink-0 text-label text-faint tabular-nums">{formatBytes(file.size)}</span>
            </span>
          {/if}
        {/snippet}
      </Tip>
      <span class="absolute -top-2 -right-2 rounded-sm surface-card">
        <IconButton
          size="xs"
          variant="outline"
          icon={X}
          label={t('composer.removeFile', { name: file.name })}
          {disabled}
          onclick={() => onremove(file.id)}
        />
      </span>
    </li>
  {/each}
</ul>
