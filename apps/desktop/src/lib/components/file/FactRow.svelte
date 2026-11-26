<script lang="ts">
  // A fact in the file popover that can be changed: its name, its value, and the mark of a choice
  // where it opens one (a menu or a list; Position turns into a field and has none).
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { fullText, Pressable } from '$lib/components/ui';
  import { ChevronDown } from '$lib/components/ui/icons';

  type Props = Omit<HTMLButtonAttributes, 'name' | 'value' | 'children'> & {
    name: string;
    value: string;
    /** It opens a choice. */
    choice?: boolean;
    /** Why it cannot be chosen now. */
    why?: string;
  };

  let { name, value, choice = true, why, ...rest }: Props = $props();
</script>

<Pressable
  {...rest}
  {why}
  inset
  class="flex min-h-9 w-full min-w-0 items-center gap-3 px-[13px] text-left text-row over:bg-hover aria-expanded:bg-hover"
>
  <span class="shrink-0 text-muted">{name}</span>
  <span class="min-w-0 flex-1 truncate text-right text-fg" use:fullText>{value}</span>
  {#if choice}<ChevronDown size={12} class="shrink-0 text-faint" />{/if}
</Pressable>
