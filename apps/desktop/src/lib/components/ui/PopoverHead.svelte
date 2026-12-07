<script lang="ts">
  // The head of a step of a popover: its name, the way back, and what else belongs to the step. A
  // name at the right gives way before the step's own. Its way back stands 6 px into the panel's 10
  // (4 under glass, where the panel has no border and its padding is 4): 4 round, 6 under glass. It
  // is as high as the field under it is less its 4 px, and its chevron and name stand where the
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

<div class="mb-1 flex h-[30px] shrink-0 items-center px-0.5 glass:px-0">
  {#if onback}
    <Pressable
      class={[
        'flex h-[30px] min-w-0 items-center gap-2.5 rounded-xs pr-2.5 pl-1.5 over:bg-hover glass:rounded-sm glass:pl-2',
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
      class={['px-2 font-semibold', right && 'max-w-[60%] shrink-0'].filter(Boolean).join(' ')}
    />
  {/if}
  {#if right}
    <span class="min-w-2 flex-1"></span>
    <span class="flex min-w-0">{@render right()}</span>
  {/if}
</div>
