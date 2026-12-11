<script lang="ts">
  // What the menu says when it has nothing to pick. The keys reach it, so that it is read out; there
  // is nothing to press.
  import { DropdownMenu } from 'bits-ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '../base/utils';
  import type { MenuEmptyProps } from '../types';
  import { menuRow } from './look';
  import { menuOf } from './state';

  let { text }: MenuEmptyProps = $props();

  const t = i18n.t;
  menuOf('Empty');
</script>

<DropdownMenu.Item onSelect={(event) => event.preventDefault()}>
  {#snippet child({ props })}
    <div
      {...props}
      aria-disabled="true"
      class={cn(
        menuRow(),
        'wrap-anywhere text-muted [&[data-highlighted]:is(:hover,:focus-visible)]:bg-transparent',
      )}
    >
      <span class="min-w-0">{text ?? t('ui.nothingToChoose')}</span>
    </div>
  {/snippet}
</DropdownMenu.Item>
