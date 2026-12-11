<script lang="ts">
  // A path, a command or a hash inside text. A path that does not fit is cut on the left, where it
  // says least, the ellipsis against what stays, and has the whole as its tooltip while it is cut.
  import { cn } from './base/utils';
  import CutText from './CutText.svelte';
  import type { MonoTextProps } from './types';

  let { text, path = false, class: className, ...rest }: MonoTextProps = $props();
</script>

{#if path}
  <CutText {...rest} {text} at="start" tip class={cn('mono select-text', className)} />
{:else}
  <span {...rest} class={cn('mono wrap-anywhere select-text', className)}>{text}</span>
{/if}
