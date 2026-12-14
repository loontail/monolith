<script lang="ts">
  // One line of text from a request or the model, cut with its ellipsis against its words where it
  // does not fit (CutText, its `tip` and `cut` too). A text with hidden characters shows them as
  // marked tokens instead (VisibleText), cut where the browser cuts it: no line of plain text does.
  import { CutText, type CutTextProps } from '@monolith/design-system';
  import { hasHidden } from '@monolith/design-system/visibleText';
  import { cn } from '@monolith/design-system/utils';
  import VisibleText from './VisibleText.svelte';

  let { text, cut = $bindable(false), tip = false, at, class: className, ...rest }: CutTextProps = $props();
</script>

{#if hasHidden(text)}
  <span {...rest} class={cn('block min-w-0 truncate text-left', className)}><VisibleText {text} /></span>
{:else}
  <CutText {...rest} {text} {at} {tip} bind:cut class={className} />
{/if}
