<script lang="ts">
  // The head of a step of a popover: its name, the way back, and what else belongs to the step. A
  // name at the right gives way before the step's own. Its way back stands where the rows do, in the
  // panel's padding, as round and as high as one of them, and its chevron and name stand where the
  // rows' icons and words do: the chevron centred in a 16 px place, the name 10 after it; pressed, it
  // is shaded at once, as a row is.
  import { i18n } from '$lib/i18n/index.svelte';
  import { ChevronLeft } from './icons';
  import CutText from './CutText.svelte';
  import { rowPressed } from './menu/look';
  import Pressable from './Pressable.svelte';
  import type { PopoverHeadProps } from './types';

  let { title, onback, right }: PopoverHeadProps = $props();

  const t = i18n.t;
</script>

<div class="mb-1 flex h-row shrink-0 items-center">
  {#if onback}
    <Pressable
      class={[
        'flex h-row min-w-0 items-center gap-icon rounded-sm ps-row-x pe-2.5 over:bg-hover',
        rowPressed.button,
        right && 'max-w-[60%] shrink-0',
      ]}
      aria-label={`${t('ui.back')}: ${title}`}
      onclick={onback}
    >
      <span class="grid size-4 shrink-0 place-items-center"><ChevronLeft size={14} /></span>
      <CutText text={title} tip class="font-semibold" />
    </Pressable>
  {:else}
    <CutText
      text={title}
      tip
      class={['px-row-x font-semibold', right && 'max-w-[60%] shrink-0'].filter(Boolean).join(' ')}
    />
  {/if}
  {#if right}
    <span class="min-w-2 flex-1"></span>
    <span class="flex min-w-0">{@render right()}</span>
  {/if}
</div>
