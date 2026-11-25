<script lang="ts" module>
  import { tv } from './tv';

  const look = tv({
    base: 'flex min-w-0 flex-col gap-3 rounded-xl border surface-card p-4',
    variants: { tone: { attention: 'border-attention-fill', plain: 'border-line-strong' } },
  });
</script>

<script lang="ts">
  // A question only the user answers: what it is, where, its whole content, and the buttons. Esc in
  // it never reaches the chat (`data-own-esc`); its other keys are the chat's.
  import { cn } from '$lib/utils';
  import { fullText } from './text';
  import type { DecisionFrameProps } from './types';

  let {
    title,
    context,
    tone = 'attention',
    class: className,
    children,
    actions,
    ...rest
  }: DecisionFrameProps = $props();

  const id = $props.id();
</script>

<section aria-labelledby={id} data-own-esc class={cn(look({ tone }), className)} {...rest}>
  <div class="flex shrink-0 items-baseline gap-2">
    <h2 {id} class="min-w-0 flex-1 font-semibold wrap-anywhere">{title}</h2>
    {#if context}<span class="max-w-[50%] shrink-0 truncate text-muted" use:fullText>{context}</span>{/if}
  </div>
  <div class="flex min-h-0 flex-col gap-3 overflow-y-auto">{@render children()}</div>
  <div class="flex shrink-0 flex-wrap items-center gap-2">{@render actions()}</div>
</section>
