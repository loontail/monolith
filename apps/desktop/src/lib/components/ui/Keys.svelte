<script lang="ts">
  // The keys of a shortcut (design-system.md 2.10): caps in Settings and tooltips, plain text beside
  // a row ("Ctrl K").
  import { cn } from '$lib/utils';
  import type { KeysProps } from './types';

  let { keys, look = 'caps', class: className, ...rest }: KeysProps = $props();
</script>

{#if look === 'plain'}
  <span {...rest} class={cn('shrink-0 text-caption whitespace-nowrap text-faint', className)}>
    {keys.join(' ')}
  </span>
{:else}
  <span {...rest} class={cn('inline-flex shrink-0 items-center gap-1', className)}>
    {#each keys as key, index (index)}
      <!-- A space to read and copy; a flex box does not draw it. -->
      {index > 0 ? ' ' : ''}<kbd>{key}</kbd>
    {/each}
  </span>
{/if}

<style>
  kbd {
    display: inline-block;
    min-width: 22px;
    height: 20px;
    padding: 0 7px;
    border-radius: var(--radius-xs);
    background: var(--selected);
    box-shadow: inset 0 -1px 0 var(--line-strong);
    color: var(--fg);
    font-family: inherit;
    font-size: var(--fs-base);
    font-weight: 400;
    line-height: 20px;
    text-align: center;
    white-space: nowrap;
  }
  @media (forced-colors: active) {
    kbd {
      outline: 1px solid CanvasText;
      outline-offset: -1px;
    }
  }
</style>
