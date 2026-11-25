<script lang="ts">
  // A fact in the file popover that opens a choice: its name, its value and a mark that it opens.
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { fullText, Pressable } from '$lib/components/ui';
  import { ChevronDown } from '$lib/components/ui/icons';

  type Props = Omit<HTMLButtonAttributes, 'name' | 'value' | 'children'> & {
    name: string;
    value: string;
    /** Why it cannot be chosen now. */
    why?: string;
  };

  let { name, value, why, ...rest }: Props = $props();
</script>

<Pressable
  {...rest}
  {why}
  inset
  class="flex min-h-9 w-full min-w-0 items-center gap-3 px-[13px] text-left text-row over:bg-hover aria-expanded:bg-hover"
>
  <span class="shrink-0 text-muted">{name}</span>
  <span class="min-w-0 flex-1 truncate text-right text-fg" use:fullText>{value}</span>
  <ChevronDown size={12} class="shrink-0 text-faint" />
</Pressable>
