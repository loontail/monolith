<script lang="ts" module>
  import { tv } from './tv';

  const look = tv({
    base: 'inline-flex h-[22px] max-w-full min-w-0 shrink-0 items-center rounded-xs border px-[7px] text-caption leading-none whitespace-nowrap glass:border-0 glass:px-2 glass:inset-ring',
    variants: {
      tone: {
        muted: 'border-line text-muted glass:inset-ring-line',
        attention: 'border-line-strong text-attention glass:inset-ring-line-strong',
        error: 'border-line-strong text-error glass:inset-ring-line-strong',
      },
    },
  });
</script>

<script lang="ts">
  // A word that says what a thing is or does, beside its name ("runs a program"). Not a control: a
  // choice of several is `Chips`. Under glass its border is a ring inside it, unlit (it has no fill).
  import { cn } from '$lib/utils';
  import CutText from './CutText.svelte';
  import type { TagProps } from './types';

  let { text, tone = 'muted', class: className, ...rest }: TagProps = $props();
</script>

<span {...rest} class={cn(look({ tone }), className)} data-tag={tone}>
  <CutText {text} tip class="leading-[18px]" />
</span>
