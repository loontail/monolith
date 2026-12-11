<script lang="ts">
  // A block of code with its language and a copy button: in a head over the code where it has a
  // language, beside its first line where it has none.
  import { cn } from './base/utils';
  import CopyButton from './CopyButton.svelte';
  import CutText from './CutText.svelte';
  import { textScrollStop } from './scroll';
  import type { CodeBlockProps } from './types';

  let { code, language, runs, class: className, ...rest }: CodeBlockProps = $props();

  const LINE_END = '\n';
</script>

<div
  class={cn(
    'overflow-hidden rounded-md border border-line surface-card',
    !language && 'grid grid-cols-[minmax(0,1fr)_auto] items-start',
    className,
  )}
  {...rest}
>
  {#if language}
    <div class="flex h-8 items-center gap-2 ps-card-in pe-1">
      <CutText text={language} tip class="flex-1 text-label text-muted" />
      <!-- In the card's corner: 24, 5 from its top as from its end (the border's pixel in it), 3 round
           (its 8 less 5). -->
      <CopyButton text={code} size="sm" tip="left" class="size-6 rounded-2xs" />
    </div>
  {/if}
  <!-- 8 over a line of 21: its first capitals stand as far from the top as its words from the side. -->
  <pre
    class="overflow-x-auto px-card-in py-2 font-mono text-code text-fg select-text focus-inset"
    {@attach textScrollStop}><code
      >{#if runs}{#each runs as line, i (i)}{#if i > 0}{LINE_END}{/if}{#each line as run, j (j)}{#if run.cls}<span
                class={run.cls}>{run.text}</span
              >{:else}{run.text}{/if}{/each}{/each}{:else}{code}{/if}</code
    ></pre>
  {#if !language}
    <!-- With no language to name there is no head: the button stands beside the code, centred on its
         first line, as far from the end as in a head. -->
    <CopyButton text={code} size="sm" tip="left" class="me-1 mt-1.5 size-6 rounded-2xs" />
  {/if}
</div>
