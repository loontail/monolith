<script lang="ts">
  // Code inside a sentence.
  import { cn } from './base/utils';
  import type { CodeTextProps } from './types';

  let { class: className, children, ...rest }: CodeTextProps = $props();
</script>

<code
  {...rest}
  class={cn(
    'code rounded-xs bg-selected box-decoration-clone px-[5px] py-px font-mono break-words text-fg select-text',
    className,
  )}
>
  {@render children()}
</code>

<style>
  .code {
    font-size: var(--fs-code-span);
  }
  @media (forced-colors: active) {
    .code {
      outline: 1px solid CanvasText;
    }
  }
</style>
