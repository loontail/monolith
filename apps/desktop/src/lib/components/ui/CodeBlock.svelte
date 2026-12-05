<script lang="ts">
  // A block of code with its language and a copy button.
  import { cn } from '$lib/utils';
  import CopyButton from './CopyButton.svelte';
  import CutText from './CutText.svelte';
  import { textScrollStop } from './scroll';
  import type { CodeBlockProps } from './types';

  let { code, language, runs, class: className, ...rest }: CodeBlockProps = $props();

  const LINE_END = '\n';
</script>

<div class={cn('overflow-hidden rounded-md border border-line surface-card', className)} {...rest}>
  <div class="flex h-[30px] items-center gap-2 pr-[3px] pl-[13px]">
    <CutText text={language ?? ''} tip class="flex-1 text-label text-muted" />
    <!-- In the card's corner: 24, 4 from its top as from its end (the border's pixel in it), 4 round
         (its 8 less 4). -->
    <CopyButton text={code} size="sm" tip="left" class="size-6 rounded-xs" />
  </div>
  <pre
    class="overflow-x-auto px-[13px] py-2.5 font-mono text-code text-fg select-text focus-inset"
    {@attach textScrollStop}><code
      >{#if runs}{#each runs as line, i (i)}{#if i > 0}{LINE_END}{/if}{#each line as run, j (j)}{#if run.cls}<span
                class={run.cls}>{run.text}</span
              >{:else}{run.text}{/if}{/each}{/each}{:else}{code}{/if}</code
    ></pre>
</div>
