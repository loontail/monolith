<script lang="ts">
  // A thing of a list whose page stands beside it (accounts, Git profiles, projects), or with `add`
  // the row that makes another one.
  import { cn } from '$lib/utils';
  import { Plus } from './icons';
  import Pressable from './Pressable.svelte';
  import StateMark from './StateMark.svelte';
  import { fullText } from './text';
  import type { MasterRowProps } from './types';

  let {
    icon: Icon,
    iconSize = 19,
    mark,
    leading,
    label,
    detail,
    trailing,
    selected = false,
    add = false,
    tone = 'nav',
    class: className,
    ...rest
  }: MasterRowProps = $props();
</script>

<Pressable
  inset
  aria-current={selected ? 'page' : undefined}
  class={cn(
    'flex w-full min-w-0 items-center gap-[11px] rounded-sm px-2.5 text-left',
    add ? 'h-10 text-muted' : 'h-12',
    !add &&
      (tone === 'nav'
        ? 'text-nav'
        : tone === 'error'
          ? 'text-error'
          : tone === 'faint'
            ? 'text-faint'
            : 'text-muted'),
    selected ? 'bg-selected text-fg' : 'over:bg-hover over:text-fg',
    className,
  )}
  {...rest}
>
  {#if add}
    <Plus size={17} class="shrink-0" />
  {:else if leading}
    <span class="flex shrink-0">{@render leading()}</span>
  {:else if Icon}
    <Icon size={iconSize} class="shrink-0 text-muted" />
  {/if}
  <span class="grid min-w-0 flex-1 leading-[1.35]">
    <span class="truncate" use:fullText>{label}</span>
    {#if detail}<span class="truncate text-label text-faint" use:fullText>{detail}</span>{/if}
  </span>
  {#if mark && mark !== 'none'}<StateMark state={mark} />{/if}
  {@render trailing?.()}
</Pressable>
