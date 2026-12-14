<script lang="ts" module>
  import type { CreateFormat } from '$lib/ipc/bindings';

  /** What a right click in the tree is on. */
  export type TreeMenuTarget =
    | { kind: 'file'; path: string; asText: boolean }
    | { kind: 'folder'; path: string }
    | { kind: 'several'; paths: readonly string[] }
    | { kind: 'empty' };

  export interface TreeMenuActions {
    open(path: string): void;
    openAsText(path: string): void;
    newEntry(mode: 'newFile' | 'newFolder', parent: string): void;
    rename(path: string): void;
    duplicate(path: string): void;
    findIn(folder: string): void;
    /** Null while no chat is open: the item is left out. */
    addToMessage: ((paths: readonly string[]) => void) | null;
    copyPaths(paths: readonly string[], relative: boolean): void;
    reveal(path: string): void;
    remove(paths: readonly string[]): void;
    collapseAll(): void;
    refresh(): void;
    /** Compress into a new archive beside them; null in a read-only folder (the item is left out). */
    compress: ((paths: readonly string[], format: CreateFormat, ext: string) => void) | null;
    /** Compress with a password: its dialog (a zip or a 7z). */
    compressLocked: (paths: readonly string[]) => void;
    /** The name the new archive most likely gets. */
    archiveName(paths: readonly string[], ext: string): string;
  }
</script>

<script lang="ts">
  // The menu of a right click in the Files tree: on a file, a folder, several rows, or the empty
  // area. Every row has its mark and, where the tree has one, its key, in groups: open it; make,
  // rename or duplicate; give it to the chat or compress it; its path and its place in Explorer;
  // Delete last. Every item works on the user's click only; Delete asks first. A file agents read as
  // they start, or a managed one, has no Rename and no Delete. Compress lists its formats with the
  // name each new archive gets and where it opens, and With a password… (a zip or a 7z, in its own
  // dialog).
  import { ContextMenu } from '@monolith/design-system';
  import {
    ArrowUpRight,
    ChevronsDownUp,
    Copy,
    CopyPlus,
    FileArchive,
    FilePlus,
    FileText,
    FolderOpen,
    FolderPlus,
    FolderSearch,
    Lock,
    Paperclip,
    Pen,
    RotateCw,
    Trash2,
  } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { CREATE_FORMATS } from '$lib/workspace/archives';
  import { isViewOnly, parentOf } from '$lib/workspace/tree';

  let { target, actions: a }: { target: TreeMenuTarget | null; actions: TreeMenuActions } = $props();
  const t = i18n.t;

  /** Add to message or Compress is offered. */
  let gives = $derived(a.addToMessage !== null || a.compress !== null);
</script>

<!-- New file and New folder, in `parent`. -->
{#snippet making(parent: string)}
  <ContextMenu.Item icon={FilePlus} onselect={() => a.newEntry('newFile', parent)}>
    {t('files.newFile')}
  </ContextMenu.Item>
  <ContextMenu.Item icon={FolderPlus} onselect={() => a.newEntry('newFolder', parent)}>
    {t('files.newFolder')}
  </ContextMenu.Item>
{/snippet}

<!-- What goes to the chat or into an archive. -->
{#snippet giving(paths: readonly string[])}
  {#if a.addToMessage}
    {@const add = a.addToMessage}
    <ContextMenu.Item icon={Paperclip} onselect={() => add(paths)}>
      {t('files.addToMessage')}
    </ContextMenu.Item>
  {/if}
  {#if a.compress}
    {@const run = a.compress}
    <ContextMenu.Sub>
      <ContextMenu.SubTrigger icon={FileArchive}>{t('files.archive.compress')}</ContextMenu.SubTrigger>
      <ContextMenu.SubContent label={t('files.archive.compress')}>
        {#each CREATE_FORMATS as f (f.format)}
          {@const name = a.archiveName(paths, f.ext)}
          <ContextMenu.Item file={{ name }} detail={t(f.hint)} onselect={() => run(paths, f.format, f.ext)}>
            <span data-compress={f.format}>{name}</span>
          </ContextMenu.Item>
        {/each}
        <ContextMenu.Divider />
        <ContextMenu.Item icon={Lock} onselect={() => a.compressLocked(paths)}>
          <span data-compress="locked">{t('files.archive.withPassword')}</span>
        </ContextMenu.Item>
      </ContextMenu.SubContent>
    </ContextMenu.Sub>
  {/if}
{/snippet}

<!-- Its path, absolute (Ctrl C, as in the tree) and relative, and its place in Explorer. -->
{#snippet place(path: string)}
  <ContextMenu.Divider />
  <ContextMenu.Item icon={Copy} keys="Ctrl C" onselect={() => a.copyPaths([path], false)}>
    {t('files.copyPath')}
  </ContextMenu.Item>
  <ContextMenu.Item icon={Copy} onselect={() => a.copyPaths([path], true)}>
    {t('files.copyRelative')}
  </ContextMenu.Item>
  <ContextMenu.Item icon={FolderOpen} onselect={() => a.reveal(path)}>{t('files.reveal')}</ContextMenu.Item>
{/snippet}

<!-- Delete, last, after a line. -->
{#snippet deleting(paths: readonly string[])}
  <ContextMenu.Divider />
  <ContextMenu.Item icon={Trash2} danger keys="Del" onselect={() => a.remove(paths)}>
    {t('files.delete')}
  </ContextMenu.Item>
{/snippet}

<ContextMenu.Content label={t('files.menu')}>
  {#if target?.kind === 'file'}
    {@const path = target.path}
    {@const fixed = isViewOnly(path)}
    <ContextMenu.Item icon={ArrowUpRight} keys="Enter" onselect={() => a.open(path)}>
      {t('files.open')}
    </ContextMenu.Item>
    {#if target.asText}
      <ContextMenu.Item icon={FileText} onselect={() => a.openAsText(path)}>
        {t('files.openAsText')}
      </ContextMenu.Item>
    {/if}
    <ContextMenu.Divider />
    {@render making(parentOf(path))}
    {#if !fixed}
      <ContextMenu.Item icon={Pen} keys="F2" onselect={() => a.rename(path)}>
        {t('files.rename')}
      </ContextMenu.Item>
    {/if}
    <ContextMenu.Item icon={CopyPlus} onselect={() => a.duplicate(path)}>
      {t('files.duplicate')}
    </ContextMenu.Item>
    {#if gives}<ContextMenu.Divider />{@render giving([path])}{/if}
    {@render place(path)}
    {#if !fixed}{@render deleting([path])}{/if}
  {:else if target?.kind === 'folder'}
    {@const path = target.path}
    {@const fixed = isViewOnly(path)}
    {@render making(path)}
    {#if !fixed}
      <ContextMenu.Item icon={Pen} keys="F2" onselect={() => a.rename(path)}>
        {t('files.rename')}
      </ContextMenu.Item>
    {/if}
    <ContextMenu.Divider />
    <ContextMenu.Item icon={FolderSearch} onselect={() => a.findIn(path)}>
      {t('files.findInFolder')}
    </ContextMenu.Item>
    {#if gives}{@render giving([path])}{/if}
    {@render place(path)}
    {#if !fixed}{@render deleting([path])}{/if}
  {:else if target?.kind === 'several'}
    {@const paths = target.paths}
    {#if gives}{@render giving(paths)}<ContextMenu.Divider />{/if}
    <ContextMenu.Item icon={Copy} keys="Ctrl C" onselect={() => a.copyPaths(paths, false)}>
      {t('files.copyPaths')}
    </ContextMenu.Item>
    {#if paths.some((p) => !isViewOnly(p))}{@render deleting(paths)}{/if}
  {:else if target?.kind === 'empty'}
    {@render making('')}
    <ContextMenu.Divider />
    <ContextMenu.Item icon={ChevronsDownUp} onselect={() => a.collapseAll()}>
      {t('files.collapse')}
    </ContextMenu.Item>
    <ContextMenu.Item icon={RotateCw} keys="F5" onselect={() => a.refresh()}>
      {t('files.refresh')}
    </ContextMenu.Item>
  {/if}
</ContextMenu.Content>
