<script lang="ts">
  // The head of a step of a popover: its name, the way back, and what else belongs to the step. A
  // name at the right gives way before the step's own. What stands in it is 8 px or more into the
  // panel's 13: 4 round.
  import { i18n } from '$lib/i18n/index.svelte';
  import { ChevronLeft } from './icons';
  import CutText from './CutText.svelte';
  import Pressable from './Pressable.svelte';
  import type { PopoverHeadProps } from './types';

  let { title, onback, right }: PopoverHeadProps = $props();

  const t = i18n.t;
</script>

<div class="mb-1 flex h-8 shrink-0 items-center px-0.5">
  {#if onback}
    <Pressable
      class={[
        'flex h-[30px] min-w-0 items-center gap-2 rounded-xs pr-2.5 pl-1.5 over:bg-hover',
        right && 'max-w-[60%] shrink-0',
      ]}
      aria-label={`${t('ui.back')}: ${title}`}
      onclick={onback}
    >
      <ChevronLeft size={14} class="shrink-0" />
      <CutText text={title} tip class="font-semibold" />
    </Pressable>
  {:else}
    <CutText
      text={title}
      tip
      class={['px-2 font-semibold', right && 'max-w-[60%] shrink-0'].filter(Boolean).join(' ')}
    />
  {/if}
  {#if right}
    <span class="min-w-2 flex-1"></span>
    <span class="flex min-w-0">{@render right()}</span>
  {/if}
</div>
