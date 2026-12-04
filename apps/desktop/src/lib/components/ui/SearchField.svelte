<script lang="ts">
  // A field that finds: panels (30 px), popovers (34 px) and the first row of
  // Search (48 px, with a line under it and no border). The clear button stands there while there is
  // something to clear and it may be; `FieldToggle`s after it.
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import { Search, X } from './icons';
  import IconButton from './IconButton.svelte';
  import Input from './Input.svelte';
  import Spinner from './Spinner.svelte';
  import type { SearchFieldProps } from './types';

  let {
    ref = $bindable(null),
    value = $bindable(''),
    placeholder,
    size = 'md',
    toggles,
    busy = false,
    invalid = false,
    clearKeys,
    onclear,
    class: className,
    ...rest
  }: SearchFieldProps = $props();

  let bar = $derived(size === 'bar');

  function clear(): void {
    value = '';
    ref?.focus();
    onclear?.();
  }
</script>

<Input
  bind:ref
  bind:value
  role="searchbox"
  {...rest}
  size="sm"
  bare={bar}
  {invalid}
  {placeholder}
  aria-label={rest['aria-label'] ?? placeholder}
  class={cn(
    'pr-1',
    // In a panel, 4 px into its 10: 6 round. As a bar its words start where the rows' under it do,
    // and a line from edge to edge closes it (under glass the rim's, from ring to ring).
    size === 'pop' && 'h-[34px] rounded-sm',
    bar &&
      'h-12 gap-1.5 rounded-none border-x-0 border-t-0 border-line pr-3 pl-4 has-[input:focus]:border-line keys:has-[input:focus]:border-line glass:mx-px glass:w-auto glass:border-b-rim glass:pr-3 glass:pl-[15px]',
    className,
  )}
>
  {#snippet leading()}
    <span
      class={cn('grid shrink-0 place-items-center', bar ? 'size-[18px] text-muted' : 'size-3.5 text-faint')}
    >
      {#if busy}<Spinner />{:else}<Search size={bar ? 16 : 14} />{/if}
    </span>
  {/snippet}
  {#snippet trailing()}
    {#if value !== '' && !rest.disabled && !rest.readonly}
      <IconButton
        label={i18n.t('ui.clear')}
        keys={clearKeys}
        icon={X}
        size="xs"
        corner="2xs"
        class="mx-0.5"
        onclick={clear}
      />
    {/if}
    {@render toggles?.()}
  {/snippet}
</Input>
