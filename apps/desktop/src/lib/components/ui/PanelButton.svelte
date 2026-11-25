<script lang="ts">
  // One of the buttons that open the panels on the right (design-system.md 2.10). Its mark belongs
  // to the panel's content: something works there, or wants the user.
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import Pressable from './Pressable.svelte';
  import StateMark, { markName } from './StateMark.svelte';
  import { tipProps } from './tip';
  import type { PanelButtonProps } from './types';

  let { label, icon: Icon, on, mark = null, class: className, ...rest }: PanelButtonProps = $props();

  let key = $derived(mark === null ? null : markName(mark));
  let name = $derived(key === null ? label : `${label}, ${i18n.t(key)}`);
</script>

<Pressable
  pressed={on}
  aria-label={name}
  {...tipProps({ text: label })}
  {...rest}
  class={cn(
    'relative inline-grid h-[30px] w-[34px] shrink-0 place-items-center rounded-sm border border-transparent select-none transition-colors',
    on ? 'bg-selected text-fg' : 'text-muted over:bg-hover over:text-fg down:veil-pressed',
    className,
  )}
>
  <Icon size={18} />
  {#if mark}
    <!-- The button's name says it; the pointer gets the button's tooltip. -->
    <span class="pointer-events-none absolute top-0.5 right-0.5 flex" aria-hidden="true">
      <StateMark state={mark} size="badge" />
    </span>
  {/if}
</Pressable>
