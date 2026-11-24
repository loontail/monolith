<script lang="ts">
  // The mark of a bypass chat (W3-03; roadmap L7: red means danger, never colour alone): the
  // shield-off glyph and the word "Bypass" in a red outline on the dark surface, no fill, so
  // it reads as serious without shouting. Used by the header, the sidebar row and the title
  // bar; `compact` is the sidebar's smaller size, `iconOnly` the chat tab's glyph (W3-13).
  import ShieldOff from '@lucide/svelte/icons/shield-off';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';

  let {
    compact = false,
    iconOnly = false,
    label,
    class: className = '',
  }: { compact?: boolean; iconOnly?: boolean; label?: string; class?: string } = $props();
  const t = i18n.t;
</script>

{#if iconOnly}
  <span
    class={cn('grid size-4 shrink-0 place-items-center', className)}
    title={label ?? t('bypass.badge.label')}
    data-bypass-badge
  >
    <ShieldOff class="size-3 text-state-error" aria-hidden="true" />
    <span class="sr-only">{label ?? t('bypass.badge.label')}</span>
  </span>
{:else}
  <span
    class={cn(
      'inline-flex shrink-0 items-center rounded-full border border-state-error/70 font-medium text-foreground',
      compact ? 'h-[18px] gap-1 px-1.5 text-[10.5px]' : 'h-7 gap-1.5 px-2.5 text-[12px]',
      className,
    )}
    title={label ?? t('bypass.badge.label')}
    data-bypass-badge
  >
    <ShieldOff class={cn('shrink-0 text-state-error', compact ? 'size-3' : 'size-3.5')} aria-hidden="true" />
    <span>{t('bypass.badge')}</span>
    <span class="sr-only">{label ?? t('bypass.badge.label')}</span>
  </span>
{/if}
