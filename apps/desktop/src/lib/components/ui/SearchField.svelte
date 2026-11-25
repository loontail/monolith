<script lang="ts">
  // A field that finds (design-system.md 2.10): panels (30 px) and popovers (34 px). The clear button
  // stands there while there is something to clear and it may be; `FieldToggle`s after it.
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
    onclear,
    class: className,
    ...rest
  }: SearchFieldProps = $props();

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
  {invalid}
  {placeholder}
  aria-label={rest['aria-label'] ?? placeholder}
  class={cn('pr-1', size === 'pop' && 'h-[34px]', className)}
>
  {#snippet leading()}
    <span class="grid size-3.5 shrink-0 place-items-center text-faint">
      {#if busy}<Spinner />{:else}<Search size={14} />{/if}
    </span>
  {/snippet}
  {#snippet trailing()}
    {#if value !== '' && !rest.disabled && !rest.readonly}
      <IconButton label={i18n.t('ui.clear')} icon={X} size="xs" class="mx-0.5" onclick={clear} />
    {/if}
    {@render toggles?.()}
  {/snippet}
</Input>
