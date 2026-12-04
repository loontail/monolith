<script lang="ts">
  // The files of a draft, above its text: a picture as itself,
  // 64 px; a PDF or a text file as a chip with its name and size, both cards in the composer (under
  // glass the picture's ring over it). Each has its close button on its corner, a plate of its own
  // ground over the picture. The tooltip says how it is sent.
  import { CutText, IconButton, Tip } from '$lib/components/ui';
  import { FileTypeIcon, X } from '$lib/components/ui/icons';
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

<!-- 12 px apart: a file's ×, 8 px out of its corner, stands clear of the next one and of the row
     above, and is pressed within 24 px. -->
<ul class="flex flex-wrap gap-3" aria-label={t('composer.files')} data-draft-files={files.length}>
  {#each files as file (file.id)}
    {@const kind = kindOf(file)}
    <li class="relative" data-draft-kind={kind}>
      <Tip text={t('attachDoc.tip', { name: file.name, size: formatBytes(file.size), kind: t(HOW[kind]) })}>
        {#snippet children({ props })}
          {#if kind === 'image' && file.url}
            <span class="block size-16 overflow-hidden rounded-lg border border-line glass-picture">
              <img {...props} src={file.url} alt={file.name} class="block size-full object-cover" />
            </span>
          {:else}
            <span
              {...props}
              class="flex h-[30px] items-center gap-2 rounded-md border border-line surface-card pr-3 pl-2.5 glass-card glass:pr-[13px] glass:pl-[11px]"
              role="img"
              aria-label={file.name}
            >
              <FileTypeIcon name={file.name} />
              <CutText text={file.name} class="max-w-[180px]" />
              <span class="shrink-0 text-label text-faint tabular-nums">{formatBytes(file.size)}</span>
            </span>
          {/if}
        {/snippet}
      </Tip>
      <IconButton
        size="xs"
        variant="outline"
        solid
        icon={X}
        label={t('composer.removeFile', { name: file.name })}
        {disabled}
        class="absolute -top-2 -right-2"
        onclick={() => onremove(file.id)}
      />
    </li>
  {/each}
</ul>
