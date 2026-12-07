<script lang="ts">
  // A step of a head's path (`Crumbs`): the separator before it, unless it is the first, then its
  // name. Nothing stands round a name but its words, a link's too: between the ink of the words
  // before the separator and its own, and between its own and this step's, there is its room, the
  // same on its two sides, and the blank of the glyphs next to it, which the row evens out by moving
  // it (crumbs.ts), so it stands as far from the one as from the other (scripts/ui/crumbs.mjs
  // measures it where it shows). A step that does something (an `onclick`, or a picker's
  // `chevron` with its trigger's props) is a quiet link: its words in the quiet colour, in the text's
  // with an underline under the pointer, pressed and while what it opens is open (the step the path
  // stands on, `current`, in the text's colour and bold at rest: Git's branch); no plate, so nothing
  // round the words moves; its focus ring round them, and a press within 24 px of height. A chevron
  // only where it opens a picker. Its words are of the row's size, on the row's baseline; short of
  // room (`bare`) a step with an icon is that icon alone, no chevron.
  import { cn } from '$lib/utils';
  import CutText from './CutText.svelte';
  import { ChevronDown, ChevronRight } from './icons';
  import Pressable from './Pressable.svelte';
  import type { CrumbProps } from './types';

  let {
    ref = $bindable(null),
    sep,
    text,
    current = false,
    icon: Icon,
    chevron = false,
    bare = false,
    onclick,
    class: className,
    ...rest
  }: CrumbProps = $props();

  let link = $derived(onclick != null || chevron);
</script>

{#if sep === '/'}
  <span class="shrink-0 px-[5px] text-faint" aria-hidden="true" data-crumb-sep>/</span>
{:else if sep === '›'}
  <!-- The chevron's 12 px box has 3.75 px of its own on each side of its line. -->
  <span class="flex shrink-0 self-center px-[2px] text-faint" aria-hidden="true" data-crumb-sep>
    <ChevronRight size={12} />
  </span>
{/if}
{#if link}
  <Pressable
    bind:ref
    {...rest}
    {onclick}
    class={cn(
      'relative hit-area inline-flex min-w-0 items-baseline gap-1 rounded-xs decoration-1 underline-offset-2 transition-colors over:text-fg over:underline down:text-fg aria-expanded:text-fg aria-expanded:underline',
      current ? 'font-semibold text-fg' : 'text-muted',
      className,
    )}
    data-crumb="link"
  >
    {@render words()}
    {#if chevron && !(bare && Icon)}<ChevronDown size={12} class="shrink-0 self-center" />{/if}
  </Pressable>
{:else}
  <span
    {...rest}
    class={cn('inline-flex min-w-0 items-baseline gap-1', current ? 'text-fg' : 'text-muted', className)}
    data-crumb="words"
  >
    {@render words()}
  </span>
{/if}

{#snippet words()}
  {#if Icon}<Icon size={14} class="shrink-0 self-center" />{/if}
  {#if !bare || !Icon}<CutText {text} />{/if}
{/snippet}
