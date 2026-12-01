<script lang="ts">
  // A folder that is picked, not typed: its label over one field that shows the path, cut on the left
  // where it says least, with the button that opens the system's picker inside it at the right; what
  // the folder makes, under it. The button stands 4 px into the field's 8: 4 round.
  import { cn } from '$lib/utils';
  import Button from './Button.svelte';
  import { CornerDownRight, Folder } from './icons';
  import MonoText from './MonoText.svelte';
  import { fullText } from './text';
  import type { FolderFieldProps } from './types';

  let {
    label,
    path,
    empty,
    choose,
    hint,
    disabled = false,
    onchoose,
    class: className,
    ...rest
  }: FolderFieldProps = $props();

  const uid = $props.id();
</script>

<div
  {...rest}
  role="group"
  aria-labelledby="{uid}-label"
  class={cn('grid grid-cols-[minmax(0,1fr)] gap-1.5', className)}
>
  <span id="{uid}-label" class="text-label font-medium wrap-anywhere text-muted">{label}</span>
  <div class="flex h-8 min-w-0 items-center gap-2 rounded-md border border-line-strong pr-[3px] pl-2.5">
    <Folder size={16} class="shrink-0 text-muted" />
    {#if path}
      <MonoText id="{uid}-path" text={path} path class="flex-1 text-code" data-folder-path />
    {:else}
      <span id="{uid}-path" class="min-w-0 flex-1 truncate text-row text-faint">{empty}</span>
    {/if}
    <Button
      variant="ghost"
      size="sm"
      corner="xs"
      class="h-6"
      {disabled}
      aria-describedby="{uid}-path"
      onclick={onchoose}
      data-folder-choose
    >
      {choose}
    </Button>
  </div>
  {#if hint}
    <p class="flex min-w-0 items-center gap-[5px] text-caption text-faint" data-folder-hint>
      <CornerDownRight size={12} class="shrink-0" />
      <span class="min-w-0 truncate" use:fullText>{hint}</span>
    </p>
  {/if}
</div>
