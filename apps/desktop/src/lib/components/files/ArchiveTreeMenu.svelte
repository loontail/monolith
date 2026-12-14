<script lang="ts" module>
  /** What a right click in an archive's tree is on (paths as the listing shows them). */
  export type ArchiveMenuTarget =
    | { kind: 'file'; path: string }
    | { kind: 'folder'; path: string }
    | { kind: 'several'; paths: readonly string[] }
    | { kind: 'empty' };

  export interface ArchiveMenuActions {
    /** Extracted beside the archive. */
    extract(paths: readonly string[]): void;
    copyPath(path: string): void;
    /** Null where the archive takes no changes: the items are left out. */
    edit: {
      newFolder(parent: string): void;
      rename(path: string): void;
      remove(paths: readonly string[]): void;
    } | null;
  }
</script>

<script lang="ts">
  // The menu of a right click in an archive's tree: on a file, a folder, several rows, or the empty
  // area, each row with its mark, as the Files tree's has it. Extract beside the archive and its path
  // always; where the archive takes changes (a zip, a tar, a 7z; a compressed tar written again whole)
  // New folder, Rename (F2) and Delete (Del, after a question). Every item works on the user's click
  // only.
  import { ContextMenu } from '@monolith/design-system';
  import { Copy, Download, FolderPlus, Pen, Trash2 } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';

  let { target, actions: a }: { target: ArchiveMenuTarget | null; actions: ArchiveMenuActions } = $props();
  const t = i18n.t;

  const parentOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
</script>

<ContextMenu.Content label={t('preview.archive.menu')}>
  {#if target?.kind === 'file' || target?.kind === 'folder'}
    {@const path = target.path}
    <ContextMenu.Item icon={Download} onselect={() => a.extract([path])}>
      {t('preview.archive.extractEntry')}
    </ContextMenu.Item>
    {#if a.edit}
      {@const edit = a.edit}
      <ContextMenu.Divider />
      <ContextMenu.Item
        icon={FolderPlus}
        onselect={() => edit.newFolder(target.kind === 'folder' ? path : parentOf(path))}
      >
        {t('files.newFolder')}
      </ContextMenu.Item>
      <ContextMenu.Item icon={Pen} keys="F2" onselect={() => edit.rename(path)}>
        {t('files.rename')}
      </ContextMenu.Item>
    {/if}
    <ContextMenu.Divider />
    <ContextMenu.Item icon={Copy} onselect={() => a.copyPath(path)}>
      {t('preview.archive.copyPath')}
    </ContextMenu.Item>
    {#if a.edit}
      {@const edit = a.edit}
      <ContextMenu.Divider />
      <ContextMenu.Item icon={Trash2} danger keys="Del" onselect={() => edit.remove([path])}>
        {t('preview.archive.deleteConfirm')}
      </ContextMenu.Item>
    {/if}
  {:else if target?.kind === 'several'}
    {@const paths = target.paths}
    <ContextMenu.Item icon={Download} onselect={() => a.extract(paths)}>
      {t('preview.archive.extractEntry')}
    </ContextMenu.Item>
    {#if a.edit}
      {@const edit = a.edit}
      <ContextMenu.Divider />
      <ContextMenu.Item icon={Trash2} danger keys="Del" onselect={() => edit.remove(paths)}>
        {t('preview.archive.deleteConfirm')}
      </ContextMenu.Item>
    {/if}
  {:else if target?.kind === 'empty' && a.edit}
    {@const edit = a.edit}
    <ContextMenu.Item icon={FolderPlus} onselect={() => edit.newFolder('')}>
      {t('files.newFolder')}
    </ContextMenu.Item>
  {/if}
</ContextMenu.Content>
