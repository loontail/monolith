<script lang="ts">
  // A path, a command or a hash inside text. A path that does not fit is cut on the left, where it
  // says least, and has the whole as its tooltip. `direction` only moves the cut: the text inside
  // keeps its own order, whatever characters it holds.
  import { cn } from '$lib/utils';
  import { fullText } from './text';
  import type { MonoTextProps } from './types';

  let { text, path = false, class: className, ...rest }: MonoTextProps = $props();
</script>

{#if path}
  <span
    {...rest}
    class={cn('mono block min-w-0 truncate text-left select-text [direction:rtl]', className)}
    use:fullText={text}
  >
    <bdi dir="ltr">{text}</bdi>
  </span>
{:else}
  <span {...rest} class={cn('mono wrap-anywhere select-text', className)}>{text}</span>
{/if}
