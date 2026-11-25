<script lang="ts">
  // What a row of a menu that picks holds (design-system.md 2.10): a mark, the name and a second
  // line, then a state mark and the check of what is picked. `Select` and the menus draw it inside
  // their own item.
  import type { Snippet } from 'svelte';
  import { cn } from '$lib/utils';
  import { Check } from '../icons';
  import StateMark from '../StateMark.svelte';
  import { fullText } from '../text';
  import type { IconComponent, MarkState, Tone } from '../types';
  import { menuDetail } from './look';

  let {
    icon: Icon,
    leading,
    detail,
    tone = 'muted',
    mark,
    checked = false,
    children,
  }: {
    icon?: IconComponent;
    leading?: Snippet;
    detail?: string;
    tone?: Tone | 'faint';
    mark?: MarkState;
    checked?: boolean;
    children: Snippet;
  } = $props();
</script>

{#if leading}
  {@render leading()}
{:else if Icon}
  <Icon size={17} class="shrink-0 text-muted" />
{/if}
<span class="grid min-w-0 flex-1 gap-0.5">
  <span class="truncate" use:fullText>{@render children()}</span>
  {#if detail}<span class={cn('truncate text-label', menuDetail[tone])} use:fullText>{detail}</span>{/if}
</span>
{#if mark}<StateMark state={mark} />{/if}
{#if checked}<Check size={16} class="shrink-0" />{/if}
