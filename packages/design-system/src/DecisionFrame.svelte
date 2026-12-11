<script lang="ts" module>
  import { tv } from './tv';

  const look = tv({
    // It takes the focus to be read, as a dialog does: its border says where it is. Under glass its
    // ring (theme.css `glass-decision`), and in the chat's dock it floats as the composer does. Its
    // words 18 px in, on the composer's (under forced colours past the border's pixel); its title's
    // capitals as far under its top (14 over a line of 20).
    base: 'flex min-w-0 flex-col gap-3 rounded-lg border surface-card px-4.5 pt-3.5 pb-4.5 outline-none glass-decision',
    variants: {
      tone: {
        attention: 'border-attention-fill',
        plain: 'border-line-strong',
      },
    },
  });
</script>

<script lang="ts">
  // A question only the user answers: what it is, where, its whole content, and the buttons. Esc in
  // it never reaches the chat (`data-own-esc`); its other keys are the chat's.
  import { cn } from './base/utils';
  import CutText from './CutText.svelte';
  import type { DecisionFrameProps } from './types';

  let {
    title,
    label,
    context,
    tone = 'attention',
    class: className,
    before,
    after,
    sub,
    children,
    actions,
    ...rest
  }: DecisionFrameProps = $props();

  const id = $props.id();
</script>

<section aria-labelledby={id} data-own-esc data-tone={tone} class={cn(look({ tone }), className)} {...rest}>
  {#if label}<p class="-mb-2.5 shrink-0 text-label text-muted wrap-anywhere">{label}</p>{/if}
  <div class="flex shrink-0 items-baseline gap-2">
    <h2 {id} class="min-w-0 flex-1 font-semibold wrap-anywhere">{title}</h2>
    {@render before?.()}
    {#if context}<CutText text={context} tip class="max-w-[50%] shrink-0 text-muted" />{/if}
    {@render after?.()}
  </div>
  {#if sub}<div class="-mt-2.5 grid shrink-0 gap-0.5 text-label wrap-anywhere">{@render sub()}</div>{/if}
  <!-- It scrolls; the focus rings of what fills its width have room inside it. -->
  <div class="-m-1 flex min-h-0 flex-col gap-3 overflow-y-auto p-1">{@render children()}</div>
  <div class="flex shrink-0 flex-wrap items-center gap-2">{@render actions()}</div>
</section>
