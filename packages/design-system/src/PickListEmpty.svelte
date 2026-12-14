<script lang="ts">
  // What the list says while it has no rows and none are on their way. Beside a row that adds, the
  // list is a list box, which holds options only: the words are one that cannot be chosen.
  import { kitText } from './words';
  import { cn } from './base/utils';
  import { rowBox } from './menu/look';
  import { pickOf } from './pick.svelte';
  import type { PickEmptyProps } from './types';

  let { text, shown }: PickEmptyProps = $props();

  const { control } = pickOf();
  const t = kitText.t;
</script>

{#if shown ?? (control.count === 0 && !control.loading)}
  <div
    {...control.hasRows ? { role: 'option', 'aria-selected': 'false', 'aria-disabled': 'true' } : {}}
    class={cn('flex items-center wrap-anywhere text-muted', rowBox)}
    aria-live="polite"
  >
    {text ?? t('ui.nothingMatches')}
  </div>
{/if}
