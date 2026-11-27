<script lang="ts" module>
  import { tv } from './tv';

  const look = tv({
    base: 'inline-flex h-[22px] max-w-full min-w-0 shrink-0 items-center rounded-xs border px-[7px] text-caption leading-none whitespace-nowrap',
    variants: {
      tone: {
        muted: 'border-line text-muted',
        attention: 'border-line-strong text-attention',
        error: 'border-line-strong text-error',
      },
    },
  });
</script>

<script lang="ts">
  // A word that says what a thing is or does, beside its name ("runs a program"). Not a control: a
  // choice of several is `Chips`.
  import { cn } from '$lib/utils';
  import { fullText } from './text';
  import type { TagProps } from './types';

  let { text, tone = 'muted', class: className, ...rest }: TagProps = $props();
</script>

<span {...rest} class={cn(look({ tone }), className)} data-tag={tone}>
  <span class="min-w-0 truncate leading-[18px]" use:fullText>{text}</span>
</span>
