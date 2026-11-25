<script lang="ts">
  // The head of a step of a popover: its name, the way back, and what else belongs to the step.
  import { i18n } from '$lib/i18n/index.svelte';
  import { ChevronLeft } from './icons';
  import Pressable from './Pressable.svelte';
  import { fullText } from './text';
  import type { PopoverHeadProps } from './types';

  let { title, onback, right }: PopoverHeadProps = $props();

  const t = i18n.t;
</script>

<div class="mb-1 flex h-8 shrink-0 items-center px-0.5">
  {#if onback}
    <Pressable
      class="flex h-[30px] min-w-0 items-center gap-2 rounded-sm pr-2.5 pl-1.5 over:bg-hover"
      aria-label={`${t('ui.back')}: ${title}`}
      onclick={onback}
    >
      <ChevronLeft size={14} class="shrink-0" />
      <span class="truncate font-semibold" use:fullText>{title}</span>
    </Pressable>
  {:else}
    <span class="min-w-0 truncate px-2 font-semibold" use:fullText>{title}</span>
  {/if}
  <span class="min-w-2 flex-1"></span>
  {@render right?.()}
</div>
