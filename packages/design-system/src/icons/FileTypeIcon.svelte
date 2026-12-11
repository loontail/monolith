<script lang="ts">
  // The icon of a file's type or of a folder's purpose, by its name, in colour as VS Code's icon
  // themes draw them (./files, from material-icon-theme). A folder has an open one. Decoration: the
  // row beside it carries the name. Until the icons' chunk is in, an empty square of its size keeps
  // the row still; without the chunk the plain marks stand in.
  import File from '@lucide/svelte/icons/file';
  import Folder from '@lucide/svelte/icons/folder';
  import FolderOpen from '@lucide/svelte/icons/folder-open';
  import { look } from '../base/theme.svelte';
  import { cn } from '../base/utils';
  import { fileIcons } from './files/load.svelte';
  import type { IconSize } from './sizes';

  interface Props {
    /** The file's or the folder's name, not its path. */
    name: string;
    folder?: boolean;
    open?: boolean;
    size?: IconSize;
    class?: string;
  }

  let { name, folder = false, open = false, size = 16, class: className }: Props = $props();

  let icons = $derived(fileIcons());
  let set = $derived(icons === 'failed' ? null : icons);
  let id = $derived(set ? set.iconId(name, folder, open) : null);
  let src = $derived(set && id ? set.iconUrl(id, look.theme) : null);
  let Plain = $derived(folder ? (open ? FolderOpen : Folder) : File);
</script>

{#if src}
  <img
    {src}
    alt=""
    width={size}
    height={size}
    draggable="false"
    aria-hidden="true"
    class={cn('shrink-0 select-none', className)}
    data-file-icon={id}
  />
{:else if icons === 'failed'}
  <Plain {size} class={cn('shrink-0', className)} />
{:else}
  <span class={cn('shrink-0', className)} style:width="{size}px" style:height="{size}px" aria-hidden="true"
  ></span>
{/if}
