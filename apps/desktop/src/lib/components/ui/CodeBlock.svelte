<script lang="ts">
  // A block of code with its language and a copy button.
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import { copied } from './copied.svelte';
  import IconButton from './IconButton.svelte';
  import { Check, Copy } from './icons';
  import { textScrollStop } from './scroll';
  import type { CodeBlockProps } from './types';

  let { code, language, runs, oncopy, foot, class: className, ...rest }: CodeBlockProps = $props();

  const t = i18n.t;
  const LINE_END = '\n';
  const copy = copied();

  function click() {
    if (oncopy) {
      oncopy();
      copy.show();
    } else void copy.write(code);
  }
</script>

<div class={cn('overflow-hidden rounded-md border border-line surface-card', className)} {...rest}>
  <div class="flex h-[30px] items-center gap-2 pr-0.5 pl-[13px]">
    <span class="min-w-0 flex-1 truncate text-label text-muted">{language ?? ''}</span>
    <IconButton
      label={copy.on ? t('ui.copied') : t('ui.copy')}
      icon={copy.on ? Check : Copy}
      size="sm"
      tip="left"
      onclick={click}
    />
  </div>
  <pre
    class="overflow-x-auto px-[13px] py-2.5 font-mono text-code text-fg select-text focus-inset"
    {@attach textScrollStop}><code
      >{#if runs}{#each runs as line, i (i)}{#if i > 0}{LINE_END}{/if}{#each line as run, j (j)}{#if run.cls}<span
                class={run.cls}>{run.text}</span
              >{:else}{run.text}{/if}{/each}{/each}{:else}{code}{/if}</code
    ></pre>
  {@render foot?.()}
</div>
